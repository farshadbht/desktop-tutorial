import json
import re


POSITIVE_DEFAULT_SECTIONS = [
    {
        "id": "image-quality",
        "label": "Image Quality",
        "description": "Resolution, rendering style, and visual clarity.",
        "text": "",
        "enabled": True,
        "collapsed": False,
    },
    {
        "id": "scene-heading",
        "label": "Scene Heading",
        "description": "Location, setting, and time of day.",
        "text": "",
        "enabled": True,
        "collapsed": False,
    },
    {
        "id": "camera-setup",
        "label": "Camera Setup",
        "description": "Shot type, angle, lens, and framing.",
        "text": "",
        "enabled": True,
        "collapsed": False,
    },
    {
        "id": "identity",
        "label": "Identity",
        "description": "Character's name, age, and gender.",
        "text": "",
        "enabled": True,
        "collapsed": False,
    },
    {
        "id": "traits",
        "label": "Traits",
        "description": "Permanent physical features like hair, eyes, and build.",
        "text": "",
        "enabled": True,
        "collapsed": False,
    },
    {
        "id": "outfit",
        "label": "Outfit",
        "description": "Clothing, footwear, and wearable accessories.",
        "text": "",
        "enabled": True,
        "collapsed": False,
    },
    {
        "id": "staging",
        "label": "Staging",
        "description": "Scene placement and relations to others.",
        "text": "",
        "enabled": True,
        "collapsed": False,
    },
    {
        "id": "action",
        "label": "Action",
        "description": "Current pose, movement, or activity.",
        "text": "",
        "enabled": True,
        "collapsed": False,
    },
    {
        "id": "props",
        "label": "Props",
        "description": "Standalone objects and items in the scene.",
        "text": "",
        "enabled": True,
        "collapsed": False,
    },
]

NEGATIVE_DEFAULT_SECTIONS = [
    {
        "id": "image-quality-problems",
        "label": "Image Quality Problems",
        "description": "Blur, noise, artifacts, and low resolution.",
        "text": "",
        "enabled": True,
        "collapsed": False,
    },
    {
        "id": "anatomy-problems",
        "label": "Anatomy Problems",
        "description": "Extra limbs, bad hands, and distorted faces.",
        "text": "",
        "enabled": True,
        "collapsed": False,
    },
    {
        "id": "style-problems",
        "label": "Style Problems",
        "description": "Unintended art styles, filters, or color shifts.",
        "text": "",
        "enabled": True,
        "collapsed": False,
    },
    {
        "id": "unwanted-objects",
        "label": "Unwanted Objects",
        "description": "Distracting items, watermarks, text, and background clutter.",
        "text": "",
        "enabled": True,
        "collapsed": False,
    },
]


def _default_sections_json(default_sections):
    return json.dumps(
        {"version": 1, "sections": default_sections},
        ensure_ascii=False,
        separators=(",", ":"),
    )


def _read_sections(sections_json, defaults):
    """Read the editor's saved section configuration safely."""
    try:
        data = json.loads(sections_json) if isinstance(sections_json, str) else {}
    except (TypeError, ValueError):
        data = {}

    if not isinstance(data, dict) or not isinstance(data.get("sections"), list):
        data = {"sections": defaults}

    sections = []
    seen_ids = set()

    for index, raw in enumerate(data["sections"]):
        if not isinstance(raw, dict):
            continue

        section_id = str(raw.get("id", "")).strip()
        if not section_id or section_id in seen_ids:
            section_id = f"section-{index + 1}"
        seen_ids.add(section_id)

        label = raw.get("label", "")
        text = raw.get("text", "")

        sections.append({
            "id": section_id,
            "label": label if isinstance(label, str) else "",
            "text": text if isinstance(text, str) else "",
            "enabled": raw.get("enabled", True) is not False,
        })

    return sections


def _format_enabled_sections(sections):
    """Flatten active section text into a standard comma-separated prompt."""
    tags = []
    seen = set()

    for section in sections:
        if not section["enabled"]:
            continue

        raw_text = section["text"]
        for part in re.split(r"[,\r\n]+", raw_text):
            tag = re.sub(r"\s+", " ", part).strip()
            if not tag:
                continue

            key = tag.casefold()
            if key in seen:
                continue

            seen.add(key)
            tags.append(tag)

    return ", ".join(tags)


def _combine_prompt(prompt_text, sections):
    """Combine a normal STRING prompt with enabled section text."""
    section_prompt = _format_enabled_sections(sections)
    direct_prompt = prompt_text.strip() if isinstance(prompt_text, str) else ""
    if direct_prompt and section_prompt:
        return direct_prompt + ", " + section_prompt
    return direct_prompt or section_prompt


def _count_token_ids(value, tokenizer=None):
    """Count prompt tokens from one primary CLIP tokenizer branch, excluding specials/padding."""
    if isinstance(value, dict):
        # SDXL/SD3 expose multiple tokenizers. Count the primary CLIP-L branch once,
        # rather than adding CLIP-G/T5 counts and reporting a misleading doubled total.
        branch = None
        for key in ("l", "h", "clip_l", "g", "clip_g", "t5xxl"):
            if key in value and value[key]:
                branch = value[key]
                break
        if branch is None:
            branch = next((item for item in value.values() if item), [])
        value = branch

    primary = None
    if tokenizer is not None:
        primary = getattr(tokenizer, "clip_l", None) or getattr(tokenizer, "clip_h", None)
        if primary is None:
            clip_name = getattr(tokenizer, "clip", None)
            if isinstance(clip_name, str):
                primary = getattr(tokenizer, "clip_" + clip_name, None)
        if primary is None:
            primary = getattr(tokenizer, "clip_g", None)
        if primary is None and hasattr(tokenizer, "start_token"):
            primary = tokenizer

    special_ids = set()
    if primary is not None:
        for attr in ("start_token", "end_token", "pad_token"):
            token_id = getattr(primary, attr, None)
            if isinstance(token_id, int):
                special_ids.add(token_id)

    def count_chunk(chunk):
        total = 0
        for token in chunk:
            token_id = token[0] if isinstance(token, (list, tuple)) and token else token
            if isinstance(token_id, int) and not isinstance(token_id, bool):
                if token_id != 0 and token_id not in special_ids:
                    total += 1
        return total

    if not isinstance(value, (list, tuple)):
        return 0

    # A tokenizer returns a list of chunks; each chunk is a list of (token_id, weight).
    if value and isinstance(value[0], (list, tuple)):
        first = value[0]
        if first and (
            isinstance(first[0], int)
            or (isinstance(first[0], (list, tuple)) and first[0] and isinstance(first[0][0], int))
        ):
            return sum(count_chunk(chunk) for chunk in value)

    return count_chunk(value)


def _token_count(clip, text):
    if not text:
        return 0
    try:
        return _count_token_ids(clip.tokenize(text), getattr(clip, "tokenizer", None))
    except Exception as error:
        print(f"[TAG MANAGER] Token counter could not tokenize text: {error}")
        return 0


class DynamicPromptEncoderBase:
    RETURN_TYPES = ("CONDITIONING",)
    RETURN_NAMES = ("conditioning",)
    FUNCTION = "encode"
    CATEGORY = "conditioning"

    DEFAULT_SECTIONS = ()

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "clip": ("CLIP",),
            },
            "optional": {
                # A genuine STRING socket for Primitive/other STRING-producing nodes.
                "prompt": (
                    "STRING",
                    {
                        "default": "",
                        "forceInput": True,
                        "multiline": True,
                        "dynamicPrompts": False,
                        "tooltip": "Optional external prompt. It is combined with enabled sections.",
                    },
                ),
                # A normal widget (not forceInput) so it is serialized with the node,
                # but it never creates a second green STRING socket.
                "sections_json": (
                    "STRING",
                    {
                        "default": _default_sections_json(cls.DEFAULT_SECTIONS),
                        "socketless": True,
                        "multiline": True,
                        "dynamicPrompts": False,
                        "tooltip": "Internal workflow-persistent section configuration.",
                    },
                ),
            },
        }

    def encode(self, clip, prompt="", sections_json=None):
        if clip is None:
            raise RuntimeError(
                "ERROR: CLIP input is invalid. Connect a valid CLIP/text encoder."
            )

        sections = _read_sections(sections_json, self.DEFAULT_SECTIONS)
        combined_prompt = _combine_prompt(prompt, sections)

        # Match the official CLIP Text Encode path: tokenize and use scheduled encoding.
        tokens = clip.tokenize(combined_prompt)
        conditioning = clip.encode_from_tokens_scheduled(tokens)

        total_count = _count_token_ids(tokens, getattr(clip, "tokenizer", None))
        section_counts = [
            {
                "id": section["id"],
                "count": _token_count(clip, section["text"]),
            }
            for section in sections
        ]

        return {
            "ui": {
                "total_token_count": [total_count],
                "section_token_counts": [json.dumps(section_counts, separators=(",", ":"))],
            },
            "result": (conditioning,),
        }


class AdvancedPositivePromptEncoder(DynamicPromptEncoderBase):
    DEFAULT_SECTIONS = POSITIVE_DEFAULT_SECTIONS


class AdvancedNegativePromptEncoder(DynamicPromptEncoderBase):
    DEFAULT_SECTIONS = NEGATIVE_DEFAULT_SECTIONS


NODE_CLASS_MAPPINGS = {
    "AdvancedPositivePromptEncoder": AdvancedPositivePromptEncoder,
    "AdvancedNegativePromptEncoder": AdvancedNegativePromptEncoder,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "AdvancedPositivePromptEncoder": "Positive CLIP Text Encode (Prompt)",
    "AdvancedNegativePromptEncoder": "Negative CLIP Text Encode (Prompt)",
}
