
import { app } from "../../../scripts/app.js";
import { api } from "../../../scripts/api.js";

const NODE_FIELDS = {
    WorldBuilder: [
        { name: "image_quality", label: "Image Quality", lines: 5 },
        { name: "scene_heading", label: "Scene Heading", lines: 2 },
        { name: "style", label: "Style", lines: 1 },
        { name: "action_and_position", label: "Action and Position", lines: 3 },
        { name: "camera_setup", label: "Camera Setup", lines: 3 },
        { name: "props", label: "Props", lines: 3 }
    ],

    CharacterBuilder: [
        { name: "gender", label: "Gender", lines: 1 },
        { name: "name_lora_trigger", label: "Character Name", lines: 1 },
        { name: "appearance_lora_triggers", label: "Appearance", lines: 3 },
        { name: "action_and_position", label: "Action and Position", lines: 3 }
    ],

    NegativePromptBuilder: [
        { name: "image_quality_problems", label: "Image Quality Problems", lines: 3 },
        { name: "anatomy_problems", label: "Anatomy Problems", lines: 3 },
        { name: "style_problems", label: "Style Problems", lines: 3 },
        { name: "unwanted_objects", label: "Unwanted Objects", lines: 3 }
    ]

};

let tagDictionaryPromise = null;

export function loadTagDictionary() {
    if (!tagDictionaryPromise) {
        tagDictionaryPromise = api.fetchApi("/tag_manager/dictionary")
            .then(response => {
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                return response.json();
            })
            .then(data => {
                if (!data || !Array.isArray(data.prompt_types)) {
                    throw new Error("Invalid tag dictionary.");
                }
                return data;
            })
            .catch(error => {
                console.warn("TAG MANAGER: Could not load tag groups.", error);
                tagDictionaryPromise = null;
                return null;
            });
    }
    return tagDictionaryPromise;
}

export function collectGroupTagTexts(group, promptType) {
    const wanted = new Set(group?.tag_ids || []);
    const found = new Map();

    function walk(categories) {
        (categories || []).forEach(category => {
            (category.tags || []).forEach(tag => {
                if (tag?.id && wanted.has(tag.id)) {
                    found.set(tag.id, String(tag.text || "").trim());
                }
            });
            walk(category.categories || []);
        });
    }

    walk(promptType?.categories || []);
    return (group?.tag_ids || [])
        .map(id => found.get(id))
        .filter(Boolean);
}

export function appendGroupTags(textarea, source, node, texts) {
    const values = [];
    const seen = new Set();

    String(textarea.value || "")
        .split(/[,\r\n]+/)
        .forEach(part => {
            const value = part.replace(/\s+/g, " ").trim();
            const key = value.toLocaleLowerCase();
            if (value && !seen.has(key)) {
                seen.add(key);
                values.push(value);
            }
        });

    texts.forEach(part => {
        const value = String(part || "").replace(/\s+/g, " ").trim();
        const key = value.toLocaleLowerCase();
        if (value && !seen.has(key)) {
            seen.add(key);
            values.push(value);
        }
    });

    textarea.value = values.length ? values.join(", ") + ", " : "";
    source.value = textarea.value;

    if (typeof source.callback === "function") {
        source.callback(textarea.value, app.canvas, node);
    }

    node.setDirtyCanvas(true, true);
}

export function collectQuickSearchTags(dictionary, nodeType, query) {
    const expectedPromptType = nodeType === "NegativePromptBuilder"
        ? "Negative Prompts"
        : "Positive Prompts";
    const promptType = (dictionary?.prompt_types || [])
        .find(item => item.name === expectedPromptType);
    const prefix = query.trim().toLocaleLowerCase();
    if (!promptType || !prefix) return [];

    const matches = [];
    function walk(categories) {
        (categories || []).forEach(category => {
            if (category?.is_favorites !== true) {
                (category.tags || []).forEach(tag => {
                    const text = String(tag?.text || "").trim();
                    if (text && text.toLocaleLowerCase().startsWith(prefix)) {
                        matches.push({
                            text,
                            favorite: tag.favorite === true
                        });
                    }
                });
                walk(category.categories || []);
            }
        });
    }
    walk(promptType.categories || []);

    matches.sort((a, b) =>
        Number(b.favorite) - Number(a.favorite) ||
        a.text.localeCompare(b.text, undefined, { sensitivity: "base" })
    );

    const seen = new Set();
    return matches.filter(item => {
        const key = item.text.toLocaleLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    }).slice(0, 12);
}

// Autocomplete for the new Positive/Negative CLIP prompt nodes.
export function collectDynamicPromptAutocompleteTags(dictionary, nodeType, query) {
    const expectedPromptType = nodeType === "NegativePromptBuilder"
        ? "Negative Prompts"
        : "Positive Prompts";
    const promptType = (dictionary?.prompt_types || [])
        .find(item => item.name === expectedPromptType);
    const prefix = String(query || "").trim().toLocaleLowerCase();
    if (!promptType || !prefix) return [];

    const ignoredLaterWords = new Set(["of","a","an","the","in","on","at","by","for","from","to","with","as","and","but","or","nor","so","yet","if","than","that","though","while","i","me","my","we","us","our","you","your","he","him","his","she","her","it","its","they","them","their","this","these","those","some","any","no","each","every","is","am","are","was","were","be","been","being","do","does","did","have","has","had","can","could","will","would","shall","should","may","might","must","about"]);
    const matches = [];

    function walk(categories) {
        (categories || []).forEach(category => {
            if (category?.is_favorites !== true) {
                (category.tags || []).forEach(tag => {
                    const text = String(tag?.text || "").trim();
                    if (!text) return;

                    // Danbooru compound tags use underscores; user-entered spaces
                    // are treated the same way. Match only at word beginnings.
                    const words = text.toLocaleLowerCase().split(/[\s_]+/).filter(Boolean);
                    if (!words.length) return;

                    const favorite = tag.favorite === true;
                    let priority = -1;

                    if (words[0].startsWith(prefix)) {
                        priority = favorite ? 0 : 1;
                    } else {
                        const laterMatch = words.slice(1).some(word =>
                            !ignoredLaterWords.has(word) && word.startsWith(prefix)
                        );
                        if (laterMatch) priority = favorite ? 2 : 3;
                    }

                    if (priority >= 0) matches.push({ text, favorite, priority });
                });
                walk(category.categories || []);
            }
        });
    }
    walk(promptType.categories || []);

    matches.sort((a, b) =>
        a.priority - b.priority ||
        a.text.localeCompare(b.text, undefined, { sensitivity: "base" })
    );

    const seen = new Set();
    return matches.filter(item => {
        const key = item.text.toLocaleLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    }).slice(0, 12).map(({ text, favorite }) => ({ text, favorite }));
}

export function appendQuickSearchTag(textarea, source, node, tagText) {
    appendGroupTags(textarea, source, node, [tagText]);
}

export function openDictionaryTagPicker(nodeType, textarea, source, node) {
    const expectedPromptType = nodeType === "NegativePromptBuilder" ? "Negative Prompts" : "Positive Prompts";
    api.fetchApi("/tag_manager/dictionary").then(response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
    }).then(dictionary => {
        tagDictionaryPromise = Promise.resolve(dictionary);
        const promptType = (dictionary.prompt_types || []).find(item => item.name === expectedPromptType);
        if (!promptType) throw new Error(`Missing ${expectedPromptType} library.`);

        const allTags = [];
        function walk(categories, path = []) {
            (categories || []).forEach(category => {
                if (category?.is_favorites) return;
                const nextPath = [...path, category.name];
                (category.tags || []).forEach(tag => {
                    const text = String(tag?.text || "").trim();
                    if (text) allTags.push({ id: tag.id, text, favorite: tag.favorite === true, path: nextPath });
                });
                walk(category.categories || [], nextPath);
            });
        }
        walk(promptType.categories || []);

        const overlay = document.createElement("div");
        Object.assign(overlay.style, { position:"fixed", inset:"0", zIndex:"100001", display:"flex", alignItems:"center", justifyContent:"center", padding:"18px", boxSizing:"border-box", background:"rgba(0,0,0,.68)" });
        const modal = document.createElement("div");
        Object.assign(modal.style, { display:"grid", gridTemplateRows:"auto auto minmax(220px,1fr) auto auto", gap:"10px", width:"min(900px,96vw)", maxWidth:"96vw", maxHeight:"88vh", padding:"14px", boxSizing:"border-box", color:"var(--input-text,#ddd)", background:"var(--comfy-menu-bg,#252525)", border:"1px solid var(--border-color,#666)", borderRadius:"9px", boxShadow:"0 12px 40px rgba(0,0,0,.65)", fontFamily:"Arial,sans-serif", fontSize:"12px" });
        const button = (label, title="") => {
            const el = document.createElement("button");
            el.type = "button"; el.textContent = label; el.title = title;
            Object.assign(el.style, { color:"var(--input-text,#ddd)", background:"var(--comfy-input-bg,#181818)", border:"1px solid var(--border-color,#666)", borderRadius:"4px", padding:"5px 9px", cursor:"pointer", fontSize:"12px" });
            return el;
        };

        const header = document.createElement("div");
        Object.assign(header.style, { display:"flex", alignItems:"center", justifyContent:"space-between", gap:"12px" });
        const title = document.createElement("strong");
        title.textContent = `DICTIONARY TAG PICKER — ${expectedPromptType.toUpperCase()}`;
        title.style.fontSize = "14px";
        const closeButton = button("×", "Close without adding tags");
        closeButton.style.fontSize = "18px";
        header.append(title, closeButton);

        const search = document.createElement("input");
        search.type = "text"; search.placeholder = "Search the entire dictionary..."; search.autocomplete = "off";
        Object.assign(search.style, { width:"100%", height:"30px", boxSizing:"border-box", padding:"5px 8px", color:"var(--input-text,#ddd)", background:"var(--comfy-input-bg,#181818)", border:"1px solid var(--border-color,#666)", borderRadius:"4px", fontSize:"12px" });

        const main = document.createElement("div");
        Object.assign(main.style, { display:"grid", gridTemplateColumns:"minmax(170px,32%) minmax(0,1fr)", gap:"9px", minHeight:"220px", overflow:"hidden" });
        const categories = document.createElement("div");
        const tagsPanel = document.createElement("div");
        [categories,tagsPanel].forEach(panel => Object.assign(panel.style, { minWidth:"0", minHeight:"0", overflow:"auto", padding:"7px", background:"var(--comfy-input-bg,#1b1b1b)", border:"1px solid var(--border-color,#555)", borderRadius:"5px" }));
        main.append(categories,tagsPanel);

        const selectedSection = document.createElement("div");
        const selectedTitle = document.createElement("div");
        selectedTitle.textContent = "SELECTED TAGS";
        Object.assign(selectedTitle.style, { fontSize:"10px", fontWeight:"700", marginBottom:"5px", color:"var(--descrip-text,#aaa)" });
        const selectedPanel = document.createElement("div");
        Object.assign(selectedPanel.style, { display:"flex", flexWrap:"wrap", alignContent:"flex-start", gap:"4px", minHeight:"42px", maxHeight:"105px", overflowY:"auto", padding:"7px", background:"var(--comfy-input-bg,#1b1b1b)", border:"1px solid var(--border-color,#555)", borderRadius:"5px" });
        selectedSection.append(selectedTitle,selectedPanel);

        const footer = document.createElement("div");
        Object.assign(footer.style, { display:"flex", alignItems:"center", justifyContent:"space-between", gap:"10px" });
        const count = document.createElement("span");
        count.textContent = "Selected: 0 tags";
        count.style.color = "var(--descrip-text,#aaa)";
        const actions = document.createElement("div");
        Object.assign(actions.style, { display:"flex", gap:"7px" });
        const cancel = button("Cancel");
        const add = button("Add Selected");
        add.disabled = true; add.style.opacity = ".45";
        actions.append(cancel,add); footer.append(count,actions);
        modal.append(header,search,main,selectedSection,footer);
        overlay.appendChild(modal); document.body.appendChild(overlay);

        const selected = [];
        const selectedIds = new Set();
        const expanded = new Set();
        let activeCategory = { is_favorites:true, name:"★ Favorites" };
        let closed = false;
        function closePicker() {
            if (closed) return;
            closed = true;
            document.removeEventListener("keydown", onKeyDown, true);
            overlay.remove();
        }
        function onKeyDown(event) {
            if (event.key === "Escape") { event.preventDefault(); closePicker(); }
        }
        document.addEventListener("keydown", onKeyDown, true);
        closeButton.addEventListener("click",closePicker);
        cancel.addEventListener("click",closePicker);
        overlay.addEventListener("mousedown",event => { if (event.target === overlay) closePicker(); });

        const favorites = () => allTags.filter(tag => tag.favorite);
        function categoryTags(category) {
            if (category?.is_favorites) return favorites();
            const ids = new Set((category?.tags || []).map(tag => tag.id));
            return allTags.filter(tag => ids.has(tag.id));
        }
        function renderSelected() {
            selectedPanel.replaceChildren();
            if (!selected.length) {
                const empty = document.createElement("span");
                empty.textContent = "No tags selected";
                empty.style.color = "var(--descrip-text,#888)";
                selectedPanel.appendChild(empty);
            }
            selected.forEach(tag => {
                const chip = document.createElement("span");
                Object.assign(chip.style, { display:"inline-flex", alignItems:"center", gap:"4px", maxWidth:"100%", padding:"3px 5px", borderRadius:"10px", background:"var(--comfy-input-bg,#303030)", border:"1px solid var(--border-color,#555)", fontSize:"10px", lineHeight:"14px" });
                const name = document.createElement("span");
                name.textContent = tag.text; name.style.overflowWrap = "anywhere";
                const remove = document.createElement("button");
                remove.type = "button"; remove.textContent = "×"; remove.title = `Remove ${tag.text}`;
                Object.assign(remove.style, { border:"0", padding:"0 1px", color:"var(--input-text,#ddd)", background:"transparent", cursor:"pointer", fontSize:"13px", lineHeight:"12px" });
                remove.addEventListener("click",() => {
                    const index = selected.findIndex(item => item.id === tag.id);
                    if (index >= 0) selected.splice(index,1);
                    selectedIds.delete(tag.id);
                    renderSelected(); renderTagList();
                });
                chip.append(name,remove); selectedPanel.appendChild(chip);
            });
            count.textContent = `Selected: ${selected.length} ${selected.length === 1 ? "tag" : "tags"}`;
            add.disabled = selected.length === 0;
            add.style.opacity = selected.length ? "1" : ".45";
            add.style.cursor = selected.length ? "pointer" : "not-allowed";
        }
        function toggleTag(tag) {
            if (selectedIds.has(tag.id)) {
                const index = selected.findIndex(item => item.id === tag.id);
                if (index >= 0) selected.splice(index,1);
                selectedIds.delete(tag.id);
            } else if (!selected.some(item => item.text.toLocaleLowerCase() === tag.text.toLocaleLowerCase())) {
                selected.push(tag); selectedIds.add(tag.id);
            }
            renderSelected(); renderTagList();
        }
        function renderTagList() {
            tagsPanel.replaceChildren();
            const query = search.value.trim().toLocaleLowerCase();
            let visible = query
                ? allTags.filter(tag => tag.text.toLocaleLowerCase().split(/\s+/).some(word => word.startsWith(query)))
                : categoryTags(activeCategory);
            if (query) visible.sort((a,b) => Number(b.favorite)-Number(a.favorite) || a.text.localeCompare(b.text,undefined,{sensitivity:"base"}));
            if (!visible.length) {
                const empty = document.createElement("div");
                empty.textContent = query ? "No results" : "This category has no tags";
                empty.style.padding = "8px"; empty.style.color = "var(--descrip-text,#999)";
                tagsPanel.appendChild(empty); return;
            }
            visible.forEach(tag => {
                const row = document.createElement("label");
                Object.assign(row.style, { display:"flex", alignItems:"center", gap:"7px", padding:"5px 4px", borderBottom:"1px solid rgba(128,128,128,.14)", cursor:"pointer", fontSize:"12px" });
                const checkbox = document.createElement("input");
                checkbox.type = "checkbox"; checkbox.checked = selectedIds.has(tag.id); checkbox.style.margin = "0";
                checkbox.addEventListener("change",() => toggleTag(tag));
                const name = document.createElement("span");
                name.textContent = tag.text; name.style.flex = "1"; name.style.minWidth = "0"; name.style.overflowWrap = "anywhere";
                if (tag.favorite) {
                    const star = document.createElement("span");
                    star.textContent = "★"; star.title = "Favorite"; star.style.color = "#e7bd65"; star.style.marginRight = "5px";
                    name.prepend(star);
                }
                row.append(checkbox,name); tagsPanel.appendChild(row);
            });
        }
        function renderCategoryTree() {
            categories.replaceChildren();
            const favRow = document.createElement("div");
            Object.assign(favRow.style, { display:"flex", gap:"3px", padding:"2px 1px" });
            const favSpacer = document.createElement("span"); favSpacer.style.width = "17px";
            const favButton = button("★ Favorites");
            Object.assign(favButton.style, { flex:"1", textAlign:"left", borderColor:activeCategory?.is_favorites ? "var(--fg-color,#aaa)" : "transparent", background:activeCategory?.is_favorites ? "var(--comfy-input-bg,#383838)" : "transparent" });
            favButton.addEventListener("click",() => { activeCategory = {is_favorites:true,name:"★ Favorites"}; search.value = ""; renderCategoryTree(); renderTagList(); });
            favRow.append(favSpacer,favButton); categories.appendChild(favRow);

            function addRow(category,depth,key) {
                const children = category.categories || [];
                const row = document.createElement("div");
                Object.assign(row.style, { display:"flex", alignItems:"center", gap:"3px", padding:"2px 1px", paddingLeft:`${depth*13+1}px` });
                const disclosure = button(children.length ? (expanded.has(key) ? "▾" : "▸") : "·");
                Object.assign(disclosure.style, { width:"17px", padding:"1px", border:"0", background:"transparent", fontSize:"13px" });
                disclosure.disabled = !children.length;
                disclosure.addEventListener("click",() => { if (expanded.has(key)) expanded.delete(key); else expanded.add(key); renderCategoryTree(); });
                const select = button(category.name);
                Object.assign(select.style, { flex:"1", minWidth:"0", textAlign:"left", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", borderColor:activeCategory === category ? "var(--fg-color,#aaa)" : "transparent", background:activeCategory === category ? "var(--comfy-input-bg,#383838)" : "transparent" });
                select.addEventListener("click",() => { activeCategory = category; search.value = ""; renderCategoryTree(); renderTagList(); });
                row.append(disclosure,select); categories.appendChild(row);
                if (expanded.has(key)) children.forEach((child,index) => addRow(child,depth+1,`${key}/${index}`));
            }
            (promptType.categories || []).filter(category => !category?.is_favorites).forEach((category,index) => addRow(category,0,String(index)));
        }

        renderCategoryTree(); renderSelected(); renderTagList();
        search.addEventListener("input",renderTagList);
        add.addEventListener("click",() => {
            if (!selected.length) return;
            appendGroupTags(textarea,source,node,selected.map(tag => tag.text));
            closePicker();
        });
        search.focus();
    }).catch(error => console.warn("TAG MANAGER: Could not open Dictionary Tag Picker.",error));
}

function positionQuickSearchMenu(menu, input) {
    const rect = input.getBoundingClientRect();
    menu.style.left = `${rect.left}px`;
    menu.style.top = `${rect.bottom + 3}px`;
    menu.style.width = `${Math.max(rect.width, 190)}px`;
}

function closeQuickSearchMenu(menu) {
    menu.replaceChildren();
    menu.style.display = "none";
}

export function populateGroupPicker(select, dictionary, textarea, source, node, nodeType) {
    const expectedPromptType = nodeType === "NegativePromptBuilder"
        ? "Negative Prompts"
        : "Positive Prompts";
    select.replaceChildren();

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Add Group";
    placeholder.hidden = true;
    placeholder.selected = true;
    select.appendChild(placeholder);
    (dictionary?.prompt_types || [])
        .filter(promptType => promptType.name === expectedPromptType)
        .forEach(promptType => {
            const groups = promptType.tag_groups || [];

            groups.forEach(group => {
                const option = document.createElement("option");
                option.value = group.id;
                option.textContent = group.name;
                option.dataset.promptType = promptType.name;
                select.appendChild(option);
            });
        });

    select.disabled = false;
    select.title = select.options.length <= 1
        ? "No tag groups available yet. Create groups in the Tag Dictionary."
        : "Insert all tags from a group";

    select.onchange = () => {
        const option = select.selectedOptions[0];
        if (!option?.value) return;

        const promptType = (dictionary.prompt_types || [])
            .find(item => item.name === option.dataset.promptType);
        const group = promptType?.tag_groups?.find(item => item.id === option.value);

        if (group && promptType) {
            appendGroupTags(
                textarea,
                source,
                node,
                collectGroupTagTexts(group, promptType)
            );
        }

        select.value = "";
    };
}

function configureTagNode(node, fitInitialSize = false) {
    const nodeType = node.comfyClass || node.type;
    const fields = NODE_FIELDS[nodeType];

    if (!fields || !node.widgets) {
        return;
    }

    // The editor may already exist because nodeCreated runs before
    // workflow widget values are restored. Refresh it when the loaded
    // workflow node is reported.
    if (node.__tagManagerGrouped) {
        const groupedTextareas = node.__tagManagerGroupedFields;

        if (groupedTextareas) {
            for (const config of fields) {
                const source = node.widgets.find(
                    widget => widget.name === config.name
                );
                const textarea = groupedTextareas.get(config.name);

                if (source && textarea) {
                    textarea.value =
                        source.value ??
                        source.element?.value ??
                        "";
                }
            }
        }

        return;
    }

    if (typeof node.addDOMWidget !== "function") {
        console.error("TAG MANAGER: addDOMWidget is unavailable.");
        return;
    }

    const sources = [];

    for (const config of fields) {
        const source = node.widgets.find(
            widget => widget.name === config.name
        );

        if (!source) {
            console.error("TAG MANAGER: Missing input:", config.name);
            return;
        }

        sources.push({ config, source });
    }

    node.__tagManagerGrouped = true;

    // Keep references so loadedGraphNode can refresh the visible fields
    // after ComfyUI restores the original widget values.
    const groupedTextareas = new Map();
    node.__tagManagerGroupedFields = groupedTextareas;

    // Hide original widgets but preserve their values.
    for (const { source } of sources) {
        source.hidden = true;
        source.type = "hidden";
    }

    const labelHeight = 15;
    const lineHeight = 18;
    const innerGap = 2;
    const fieldGap = 5;
    const fieldPadding = 4;
    const outerPadding = 5;

    function fieldMinimumHeight(lines) {
        return (
            labelHeight +
            innerGap +
            lines * lineHeight +
            fieldPadding * 2 +
            2
        );
    }

    const groupMinHeight =
        fields.reduce(
            (total, field) =>
                total + fieldMinimumHeight(field.lines),
            0
        ) +
        fieldGap * (fields.length - 1) +
        outerPadding * 2 +
        2;

    // Outer container.
    const root = document.createElement("div");

    root.style.width = "100%";
    root.style.minWidth = "0";
    root.style.maxWidth = "100%";
    root.style.height = "100%";
    root.style.minHeight = `${groupMinHeight}px`;
    root.style.boxSizing = "border-box";
    root.style.display = "flex";
    root.style.flexDirection = "column";
    root.style.gap = `${fieldGap}px`;
    root.style.padding = `${outerPadding}px`;
    root.style.border = "1px solid var(--border-color, #555)";
    root.style.borderRadius = "7px";
    root.style.background = "var(--comfy-input-bg, #222)";
    root.style.overflow = "hidden";

    // Individual fields.
    for (const { config, source } of sources) {
        const field = document.createElement("div");

        field.style.display = "flex";
        field.style.flexDirection = "column";
        field.style.flex = `${config.lines} 1 0`;
        field.style.minHeight =
            `${fieldMinimumHeight(config.lines)}px`;
        field.style.minWidth = "0";
        field.style.boxSizing = "border-box";
        field.style.gap = `${innerGap}px`;
        field.style.padding = `${fieldPadding}px`;
        field.style.border =
            "1px solid var(--border-color, #555)";
        field.style.borderRadius = "5px";
        field.style.overflow = "hidden";

        const labelRow = document.createElement("div");
        labelRow.style.display = "flex";
        labelRow.style.alignItems = "center";
        labelRow.style.justifyContent = "space-between";
        labelRow.style.flex = `0 0 ${labelHeight}px`;
        labelRow.style.height = `${labelHeight}px`;
        labelRow.style.minWidth = "0";
        labelRow.style.gap = "6px";

        const label = document.createElement("div");
        label.textContent = config.label;
        label.style.flex = "1 1 auto";
        label.style.minWidth = "0";
        label.style.height = `${labelHeight}px`;
        label.style.lineHeight = `${labelHeight}px`;
        label.style.fontSize = "11px";
        label.style.fontWeight = "600";
        label.style.color = "var(--input-text, #ddd)";
        label.style.whiteSpace = "nowrap";
        label.style.overflow = "hidden";
        label.style.textOverflow = "ellipsis";

        const groupPicker = document.createElement("select");
        groupPicker.style.flex = "0 1 auto";
        groupPicker.style.width = "max-content";
        groupPicker.style.minWidth = "62px";
        groupPicker.style.maxWidth = "45%";
        groupPicker.style.height = "15px";
        groupPicker.style.padding = "0 3px";
        groupPicker.style.margin = "0";
        groupPicker.style.fontSize = "10px";
        groupPicker.style.lineHeight = "13px";
        groupPicker.style.color = "var(--input-text, #ddd)";
        groupPicker.style.background = "var(--comfy-input-bg, #181818)";
        groupPicker.style.border = "1px solid var(--border-color, #555)";
        groupPicker.style.borderRadius = "3px";
        groupPicker.setAttribute("aria-label", `Insert a tag group into ${config.label}`);
        groupPicker.disabled = false;
        loadTagDictionary().then(dictionary => {
            if (dictionary) populateGroupPicker(groupPicker, dictionary, textarea, source, node, nodeType);
        });        groupPicker.addEventListener("focus", async () => {
            try {
                const response = await api.fetchApi("/tag_manager/dictionary");
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const freshDictionary = await response.json();
                tagDictionaryPromise = Promise.resolve(freshDictionary);
                populateGroupPicker(groupPicker, freshDictionary, textarea, source, node, nodeType);
            } catch (error) {
                console.warn("TAG MANAGER: Could not refresh tag groups.", error);
            }
        });

        const textarea = document.createElement("textarea");

        groupedTextareas.set(config.name, textarea);

        textarea.value =
            source.value ??
            source.element?.value ??
            "";

        textarea.rows = config.lines;
        textarea.spellcheck = false;

        textarea.style.display = "block";
        textarea.style.flex = "1 1 auto";
        textarea.style.height = "0";
        textarea.style.minHeight =
            `${config.lines * lineHeight}px`;
        textarea.style.width = "100%";
        textarea.style.minWidth = "0";
        textarea.style.boxSizing = "border-box";
        textarea.style.resize = "none";
        textarea.style.padding = "3px";
        textarea.style.margin = "0";
        textarea.style.border =
            "1px solid var(--border-color, #555)";
        textarea.style.borderRadius = "3px";
        textarea.style.background = "var(--comfy-input-bg, #181818)";
        textarea.style.color = "var(--input-text, #ddd)";
        textarea.style.font = "12px monospace";
        textarea.style.lineHeight = `${lineHeight}px`;
        textarea.style.overflowY = "auto";

        // Synchronize with the original ComfyUI input.
        textarea.addEventListener("input", () => {
            source.value = textarea.value;

            if (typeof source.callback === "function") {
                source.callback(
                    textarea.value,
                    app.canvas,
                    node
                );
            }

            node.setDirtyCanvas(true, true);
        });

        const searchInput = document.createElement("input");
        searchInput.type = "text";
        searchInput.placeholder = "Search tags...";
        searchInput.autocomplete = "off";
        searchInput.spellcheck = false;
        searchInput.setAttribute("aria-label", `Search ${nodeType === "NegativePromptBuilder" ? "negative" : "positive"} tags for ${config.label}`);
        searchInput.style.flex = "0 1 112px";
        searchInput.style.width = "112px";
        searchInput.style.minWidth = "68px";
        searchInput.style.maxWidth = "25%";
        searchInput.style.height = "15px";
        searchInput.style.boxSizing = "border-box";
        searchInput.style.padding = "0 4px";
        searchInput.style.margin = "0";
        searchInput.style.fontSize = "10px";
        searchInput.style.lineHeight = "13px";
        searchInput.style.color = "var(--input-text, #ddd)";
        searchInput.style.background = "var(--comfy-input-bg, #181818)";
        searchInput.style.border = "1px solid var(--border-color, #555)";
        searchInput.style.borderRadius = "3px";

        const addTagButton = document.createElement("button");
        addTagButton.type = "button";
        addTagButton.textContent = "Add Tag";
        addTagButton.title = "Add the selected search result to this field";
        addTagButton.style.flex = "0 0 auto";
        addTagButton.style.height = "15px";
        addTagButton.style.padding = "0 5px";
        addTagButton.style.margin = "0";
        addTagButton.style.fontSize = "10px";
        addTagButton.style.lineHeight = "13px";
        addTagButton.style.color = "var(--input-text, #ddd)";
        addTagButton.style.background = "var(--comfy-input-bg, #181818)";
        addTagButton.style.border = "1px solid var(--border-color, #555)";
        addTagButton.style.borderRadius = "3px";
        addTagButton.style.cursor = "pointer";

        const searchMenu = document.createElement("div");
        searchMenu.style.position = "fixed";
        searchMenu.style.display = "none";
        searchMenu.style.zIndex = "100000";
        searchMenu.style.maxHeight = "240px";
        searchMenu.style.overflowY = "auto";
        searchMenu.style.padding = "3px";
        searchMenu.style.background = "var(--comfy-menu-bg, #252525)";
        searchMenu.style.border = "1px solid var(--border-color, #666)";
        searchMenu.style.borderRadius = "4px";
        searchMenu.style.boxShadow = "0 4px 12px rgba(0,0,0,.55)";
        document.body.appendChild(searchMenu);

        let selectedSearchTag = "";

        function renderSearchResults(dictionary) {
            const query = searchInput.value.trim();
            searchMenu.replaceChildren();
            selectedSearchTag = "";
            if (!query) {
                closeQuickSearchMenu(searchMenu);
                return;
            }

            const results = collectQuickSearchTags(dictionary, nodeType, query);
            if (!results.length) {
                const empty = document.createElement("div");
                empty.textContent = "No results";
                empty.style.padding = "6px 8px";
                empty.style.color = "#999";
                empty.style.fontSize = "11px";
                searchMenu.appendChild(empty);
            } else {
                results.forEach(result => {
                    const option = document.createElement("button");
                    option.type = "button";
                    option.textContent = result.text;
                    option.title = result.favorite ? "Favorite tag" : result.text;
                    option.style.display = "block";
                    option.style.width = "100%";
                    option.style.padding = "5px 7px";
                    option.style.border = "0";
                    option.style.borderRadius = "3px";
                    option.style.textAlign = "left";
                    option.style.fontSize = "11px";
                    option.style.color = "#eee";
                    option.style.background = "transparent";
                    option.style.cursor = "pointer";
                    if (result.favorite) {
                        option.style.color = "#f0c878";
                    }
                    option.addEventListener("mouseenter", () => {
                        option.style.background = "#454545";
                    });
                    option.addEventListener("mouseleave", () => {
                        option.style.background = "transparent";
                    });
                    option.addEventListener("mousedown", event => {
                        event.preventDefault();
                        selectedSearchTag = result.text;
                        searchInput.value = result.text;
                        closeQuickSearchMenu(searchMenu);
                        searchInput.focus();
                    });
                    searchMenu.appendChild(option);
                });
            }
            positionQuickSearchMenu(searchMenu, searchInput);
            searchMenu.style.display = "block";
        }

        searchInput.addEventListener("focus", async () => {
            try {
                const response = await api.fetchApi("/tag_manager/dictionary");
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const freshDictionary = await response.json();
                tagDictionaryPromise = Promise.resolve(freshDictionary);
                renderSearchResults(freshDictionary);
            } catch (error) {
                console.warn("TAG MANAGER: Could not refresh tags for quick search.", error);
            }
        });

        searchInput.addEventListener("input", async () => {
            selectedSearchTag = "";
            const dictionary = await loadTagDictionary();
            if (dictionary) renderSearchResults(dictionary);
        });

        searchInput.addEventListener("keydown", event => {
            if (event.key === "Enter") {
                event.preventDefault();
                addTagButton.click();
            } else if (event.key === "Escape") {
                closeQuickSearchMenu(searchMenu);
            }
        });

        addTagButton.addEventListener("click", () => {
            if (!selectedSearchTag) {
                if (!searchInput.value.trim()) {
                    closeQuickSearchMenu(searchMenu);
                    openDictionaryTagPicker(nodeType, textarea, source, node);
                } else {
                    searchInput.focus();
                }
                return;
            }
            appendQuickSearchTag(textarea, source, node, selectedSearchTag);
            searchInput.value = "";
            selectedSearchTag = "";
            closeQuickSearchMenu(searchMenu);
        });

        document.addEventListener("mousedown", event => {
            if (!searchMenu.contains(event.target) &&
                event.target !== searchInput &&
                event.target !== addTagButton) {
                closeQuickSearchMenu(searchMenu);
            }
        });

        window.addEventListener("resize", () => {
            if (searchMenu.style.display !== "none") {
                positionQuickSearchMenu(searchMenu, searchInput);
            }
        });

        labelRow.append(label, searchInput, addTagButton, groupPicker);
        field.appendChild(labelRow);
        field.appendChild(textarea);
        root.appendChild(field);
    }

    let groupWidget = null;
    let initializing = true;

    // Create one grouped DOM widget.
    groupWidget = node.addDOMWidget(
        "tag_manager_grouped_editor",
        "custom",
        root,
        {
            serialize: false,
            hideOnZoom: false,
            hideInPanel: true,

            getMinHeight: () => groupMinHeight,

            getHeight: () => {
                if (initializing) {
                    return groupMinHeight;
                }

                const top = groupWidget?.y ?? 0;

                return Math.max(
                    groupMinHeight,
                    node.size[1] - top - 12
                );
            },

            afterResize: () => {
                syncWidgetWidth();
                root.style.height = "100%";
                node.setDirtyCanvas(true, true);
            }
        }
    );

    // Keep editor width synchronized with node width.
    function syncWidgetWidth() {
        if (!groupWidget) return;

        groupWidget.width = node.size[0];
        root.style.width = "100%";
        root.style.maxWidth = "100%";
        root.style.minWidth = "0";
    }

    groupWidget.computeLayoutSize = () => ({
        minHeight: groupMinHeight,
        minWidth: 0
    });

    // Set initial size for newly created nodes.
    if (fitInitialSize) {
        const calculatedSize = node.computeSize();

        node.setSize([
            Math.max(node.size[0], calculatedSize[0]),
            calculatedSize[1]
        ]);
    }

    syncWidgetWidth();

    initializing = false;

    node.setDirtyCanvas(true, true);
}

app.registerExtension({
    name: "TAG_MANAGER.GroupedEditor",

    nodeCreated(node) {
        configureTagNode(node, true);
    },

    loadedGraphNode(node) {
        configureTagNode(node, false);
    }
});