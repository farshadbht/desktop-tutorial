
import re
import json
from pathlib import Path

from aiohttp import web
from server import PromptServer


# ============================================================
# TAG DICTIONARY STORAGE
# ============================================================

import uuid
import shutil

DICTIONARY_PATH = Path(__file__).resolve().parent / "tag_dictionary.json"
DICTIONARY_BACKUP_PATH = DICTIONARY_PATH.with_name("tag_dictionary.v3.backup.json")
DICTIONARY_V4_BACKUP_PATH = DICTIONARY_PATH.with_name("tag_dictionary.v4.backup.json")
print(f"[TAG MANAGER] Backend loaded from: {Path(__file__).resolve()}")


DEFAULT_DICTIONARY = {
    "version": 1,
    "categories": [
        {"name": "Image Quality", "tags": ["masterpiece", "best quality", "highly detailed", "ultra-detailed"]},
        {"name": "Gender", "tags": ["1girl", "1boy", "multiple girls", "multiple boys"]},
        {"name": "Appearance", "tags": ["pale skin", "fair skin", "tall", "short", "slender", "muscular"]},
        {"name": "Hair", "tags": ["long hair", "short hair", "ponytail", "twintails", "braided hair"]},
        {"name": "Eyes", "tags": ["blue eyes", "red eyes", "green eyes", "brown eyes"]},
        {"name": "Clothing", "tags": ["school uniform", "dress", "armor", "casual clothes"]},
        {"name": "Camera Angles", "tags": ["from above", "from below", "eye-level", "side view", "front view", "back view"]},
        {"name": "Poses", "tags": ["standing", "sitting", "kneeling", "lying down"]},
        {"name": "Lighting", "tags": ["cinematic lighting", "soft lighting", "dramatic lighting", "rim lighting"]},
        {"name": "Art Styles", "tags": ["anime", "semi-realistic", "cel shading", "painterly"]},
        {"name": "Action and Position", "tags": []},
        {"name": "Props", "tags": []}
    ]
}


def save_dictionary(data):
    temporary_path = DICTIONARY_PATH.with_suffix(".json.tmp")
    temporary_path.write_text(
        json.dumps(data, ensure_ascii=False, indent=4),
        encoding="utf-8"
    )
    temporary_path.replace(DICTIONARY_PATH)


def _clean_name(value):
    if not isinstance(value, str):
        return ""
    return re.sub(r"\s+", " ", value).strip()


def _normalize_tags(raw_tags, used_ids):
    if not isinstance(raw_tags, list):
        return []

    tags = []

    for raw_tag in raw_tags:
        if isinstance(raw_tag, str):
            text = re.sub(r"\s+", " ", raw_tag).strip()
            tag_id = ""
            favorite = False
        elif isinstance(raw_tag, dict):
            text = re.sub(r"\s+", " ", str(raw_tag.get("text", ""))).strip()
            tag_id = str(raw_tag.get("id", "")).strip()
            favorite = raw_tag.get("favorite", False) is True
        else:
            continue

        if not text:
            continue

        if not tag_id or tag_id in used_ids:
            tag_id = uuid.uuid4().hex

        used_ids.add(tag_id)

        tags.append({
            "id": tag_id,
            "text": text,
            "favorite": favorite
        })

    # Preserve the user's manual tag order.
    return tags


def _normalize_category_list(raw_categories, used_ids, allow_favorites=False):
    if not isinstance(raw_categories, list):
        raw_categories = []

    categories = []
    seen_names = set()

    for raw_category in raw_categories:
        if not isinstance(raw_category, dict):
            continue

        is_favorites = raw_category.get("is_favorites") is True
        name = _clean_name(raw_category.get("name", ""))

        if is_favorites:
            if allow_favorites:
                continue
            continue

        if not name or name.casefold() == "★ favorites".casefold():
            continue

        key = name.casefold()
        if key in seen_names:
            continue
        seen_names.add(key)

        tags = _normalize_tags(raw_category.get("tags", []), used_ids)

        # Version 3 used "subcategories"; version 4 stores every level as "categories".
        raw_children = raw_category.get("categories")
        if not isinstance(raw_children, list):
            raw_children = raw_category.get("subcategories", [])
        children = _normalize_category_list(raw_children, used_ids, allow_favorites=True)

        categories.append({
            "name": name,
            "tags": tags,
            "categories": children
        })

    # Preserve the user's manual category order.
    if not allow_favorites:
        categories.insert(0, {
            "name": "★ Favorites",
            "is_favorites": True,
            "tags": [],
            "categories": []
        })
    return categories



def _collect_tag_ids(categories):
    result = set()
    for category in categories or []:
        for tag in category.get("tags", []):
            if isinstance(tag, dict) and tag.get("id"):
                result.add(tag["id"])
        result.update(_collect_tag_ids(category.get("categories", [])))
    return result


def _normalize_tag_groups(raw_groups, valid_tag_ids, used_group_ids):
    if not isinstance(raw_groups, list):
        raw_groups = []

    groups = []
    seen_names = set()

    for raw_group in raw_groups:
        if not isinstance(raw_group, dict):
            continue

        name = _clean_name(raw_group.get("name", ""))
        if not name or name.casefold() in seen_names:
            continue
        seen_names.add(name.casefold())

        group_id = str(raw_group.get("id", "")).strip()
        if not group_id or group_id in used_group_ids:
            group_id = uuid.uuid4().hex
        used_group_ids.add(group_id)

        raw_tag_ids = raw_group.get("tag_ids", [])
        if not isinstance(raw_tag_ids, list):
            raw_tag_ids = []

        tag_ids = []
        seen_tag_ids = set()
        for raw_tag_id in raw_tag_ids:
            tag_id = str(raw_tag_id).strip()
            if tag_id in valid_tag_ids and tag_id not in seen_tag_ids:
                seen_tag_ids.add(tag_id)
                tag_ids.append(tag_id)

        groups.append({
            "id": group_id,
            "name": name,
            "tag_ids": tag_ids
        })

    return groups


def normalize_dictionary(data):
    if not isinstance(data, dict):
        raise ValueError("Dictionary must be an object.")

    used_ids = set()
    used_group_ids = set()
    version = data.get("version", 1)

    if version >= 3:
        raw_prompt_types = data.get("prompt_types")
        if not isinstance(raw_prompt_types, list):
            raise ValueError("Prompt types must be a list.")

        prompt_type_map = {}
        for item in raw_prompt_types:
            if not isinstance(item, dict):
                continue
            name = _clean_name(item.get("name", ""))
            if name in ("Positive Prompts", "Negative Prompts"):
                prompt_type_map[name] = item

        positive_item = prompt_type_map.get("Positive Prompts", {})
        negative_item = prompt_type_map.get("Negative Prompts", {})
        positive_raw = positive_item.get("categories", [])
        negative_raw = negative_item.get("categories", [])

    else:
        positive_item = {}
        negative_item = {}
        positive_raw = data.get("categories")
        if not isinstance(positive_raw, list):
            raise ValueError("Categories must be a list.")
        negative_raw = [
            {"name": "Anatomy Problems", "tags": []},
            {"name": "Image Quality Problems", "tags": []},
            {"name": "Unwanted Objects", "tags": []},
            {"name": "Style Problems", "tags": []}
        ]

    positive_categories = _normalize_category_list(positive_raw, used_ids)
    positive_tag_ids = _collect_tag_ids(positive_categories)
    negative_categories = _normalize_category_list(negative_raw, used_ids)
    negative_tag_ids = _collect_tag_ids(negative_categories)

    positive_groups = _normalize_tag_groups(
        positive_item.get("tag_groups", []) if version >= 3 else [],
        positive_tag_ids,
        used_group_ids
    )
    negative_groups = _normalize_tag_groups(
        negative_item.get("tag_groups", []) if version >= 3 else [],
        negative_tag_ids,
        used_group_ids
    )

    return {
        "version": 5,
        "prompt_types": [
            {
                "name": "Positive Prompts",
                "categories": positive_categories,
                "tag_groups": positive_groups
            },
            {
                "name": "Negative Prompts",
                "categories": negative_categories,
                "tag_groups": negative_groups
            }
        ]
    }

def load_dictionary():
    if not DICTIONARY_PATH.exists():
        normalized = normalize_dictionary(DEFAULT_DICTIONARY)
        save_dictionary(normalized)
        return normalized

    try:
        original_text = DICTIONARY_PATH.read_text(encoding="utf-8")
        data = json.loads(original_text)
        normalized = normalize_dictionary(data)

        original_version = data.get("version", 1)
        if original_version < 4:
            if not DICTIONARY_BACKUP_PATH.exists():
                shutil.copy2(DICTIONARY_PATH, DICTIONARY_BACKUP_PATH)
            save_dictionary(normalized)
            print("[TAG MANAGER] Dictionary upgraded to version 5. Original pre-v4 backup preserved.")

        elif original_version < 5:
            if not DICTIONARY_V4_BACKUP_PATH.exists():
                shutil.copy2(DICTIONARY_PATH, DICTIONARY_V4_BACKUP_PATH)
            save_dictionary(normalized)
            print("[TAG MANAGER] Dictionary upgraded to version 5. Version 4 backup preserved.")

        elif normalized != data:
            save_dictionary(normalized)

        return normalized

    except Exception as error:
        print(f"[TAG MANAGER] Dictionary loading error: {error}")
        raise ValueError(
            "The tag dictionary could not be loaded. The original file was left untouched."
        ) from error


# ============================================================
# TAG DICTIONARY API
# ============================================================

routes = PromptServer.instance.routes


@routes.get("/tag_manager/dictionary")
async def get_tag_dictionary(request):
    try:
        data = load_dictionary()
        return web.json_response(data)

    except Exception as error:
        print(f"[TAG MANAGER] Dictionary API error: {error}")
        return web.json_response(
            {"error": str(error)},
            status=500
        )


@routes.post("/tag_manager/dictionary")
async def save_tag_dictionary(request):
    try:
        data = await request.json()
        normalized = normalize_dictionary(data)
        save_dictionary(normalized)

        return web.json_response({
            "success": True,
            "dictionary": normalized
        })

    except Exception as error:
        print(f"[TAG MANAGER] Dictionary save error: {error}")
        return web.json_response(
            {"success": False, "error": str(error)},
            status=400
        )


print("[TAG MANAGER] Dictionary GET/POST routes registered.")

# ============================================================
# TAG BUILDER NODES
# ============================================================

class TagBuilderBase:

    @classmethod
    def INPUT_TYPES(cls):
        inputs = {"required": {"clip": ("CLIP",)}}

        for field_name, label in cls.FIELDS:
            inputs["required"][field_name] = (
                "STRING",
                {
                    "multiline": True,
                    "default": "",
                    "placeholder": " ",
                    "dynamicPrompts": False,
                },
            )

        return inputs

    RETURN_TYPES = ("CONDITIONING",)
    RETURN_NAMES = ("conditioning",)
    FUNCTION = "encode"

    def format_tags(self, fields):
        result = []
        seen = set()

        for field in fields:
            if not field:
                continue

            parts = re.split(r"[,\r\n]+", field)

            for part in parts:
                tag = re.sub(r"\s+", " ", part).strip()

                if not tag:
                    continue

                key = tag.casefold()

                if key not in seen:
                    seen.add(key)
                    result.append(tag)

        if not result:
            return ""

        return ", ".join(result) + ", "

    def encode(self, clip, **kwargs):
        fields = [
            kwargs[field_name]
            for field_name, label in self.FIELDS
        ]

        prompt = self.format_tags(fields)

        tokens = clip.tokenize(prompt)
        conditioning, pooled = clip.encode_from_tokens(
            tokens,
            return_pooled=True,
        )

        return (
            [[conditioning, {"pooled_output": pooled}]],
        )


class WorldBuilder(TagBuilderBase):

    CATEGORY = "TAG MANAGER / WORLD"

    FIELDS = [
        ("image_quality", "Image Quality"),
        ("scene_heading", "Scene Heading (Time & Location)"),
        ("style", "Style"),
        ("action_and_position", "Action and Position"),
        ("camera_setup", "Camera Setup"),
        ("props", "Props"),
    ]


class CharacterBuilder(TagBuilderBase):

    CATEGORY = "TAG MANAGER / CHARACTER"

    FIELDS = [
        ("gender", "Gender"),
        ("name_lora_trigger", "Name (LoRA Trigger Word)"),
        ("appearance_lora_triggers", "Appearance (LoRA Trigger Words)"),
        ("action_and_position", "Action and Position"),
    ]


class NegativePromptBuilder(TagBuilderBase):

    CATEGORY = "TAG MANAGER / NEGATIVE"

    FIELDS = [
        ("image_quality_problems", "Image Quality Problems"),
        ("anatomy_problems", "Anatomy Problems"),
        ("style_problems", "Style Problems"),
        ("unwanted_objects", "Unwanted Objects"),
    ]


NODE_CLASS_MAPPINGS = {
    "WorldBuilder": WorldBuilder,
    "CharacterBuilder": CharacterBuilder,
    "NegativePromptBuilder": NegativePromptBuilder,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "WorldBuilder": "UNIVERSAL POSITIVE PROMPTS",
    "CharacterBuilder": "CHARACTER POSITIVE PROMPTS",
    "NegativePromptBuilder": "UNIVERSAL NEGATIVE PROMPTS",
}

WEB_DIRECTORY = "./web"


# ============================================================
# DYNAMIC PROMPT ENCODER NODES
# ============================================================

from .dynamic_prompt_nodes import (
    NODE_CLASS_MAPPINGS as DYNAMIC_PROMPT_NODE_CLASS_MAPPINGS,
    NODE_DISPLAY_NAME_MAPPINGS as DYNAMIC_PROMPT_NODE_DISPLAY_NAME_MAPPINGS,
)

NODE_CLASS_MAPPINGS.update(DYNAMIC_PROMPT_NODE_CLASS_MAPPINGS)
NODE_DISPLAY_NAME_MAPPINGS.update(DYNAMIC_PROMPT_NODE_DISPLAY_NAME_MAPPINGS)
