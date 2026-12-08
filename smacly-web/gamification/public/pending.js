// Avisos pendientes: icono junto al marcador y panel propio, aparte del de progreso. Lista los
// avisos abiertos de los bloques que hay en el editor y permite ir a cada uno.
// Lo carga gamification.js; usa del editor workspace, socket, translate y #points.
(function () {
    // Mismos textos que los avisos emergentes (FLINK_TOPIC_HANDLERS de server.js)
    var MESSAGES = {
        DEP001: "dep001_deprecatedCompiler", NTD001: "ntd001_varWithoutValue", NTD002: "ntd002_tooManyPublicFunctions",
        NTD003: "ntd003_interfaceInheritance", NTD004: "ntd004_abstractInheritance", NTD005: "ntd005_callInLoop",
        NTD006: "ntd006_unboundedLoop", NTD007: "ntd007_blockValues", PRG002: "prg002_compilerNotDefined",
        PRG003: "prg003_functionWithoutBody", PRG004: "prg004_modifierWithoutBody", SCE002: "sce002_missingErrorHandling",
        SCE003: "sce003_missingModifiers", SCE005: "sce005_compilerTooLow", SCE006: "sce006_useSafeMath",
        SCE007: "sce007_reentrancy", SCE008: "sce008_uncheckedCall", SCE009: "sce009_txOrigin",
        SYE001: "sye001_invalidCompiler", SYE002: "sye_duplicateItem", SYE003: "sye_duplicateItem", SYE004: "sye_duplicateItem"
    };
    var DUPLICATED = { SYE002: "interface", SYE003: "library", SYE004: "contract" };

    var warnings = [];
    var button, counter, panel, timer;

    function element(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function blockName(block) {
        return (block && block.getFieldValue("name")) || "";
    }

    function message(warning, block) {
        if (!MESSAGES[warning.topic]) return warning.topic;
        return translate("toasts." + MESSAGES[warning.topic], {
            name: warning.name || blockName(block),
            type: DUPLICATED[warning.topic] || ""
        });
    }

    function render() {
        if (!window.I18N) return;
        // Un bloque borrado deja de estar pendiente aunque no se haya vuelto a evaluar
        var open = warnings.filter(function (w) { return workspace.getBlockById(w.blockId); });
        var title = translate("gamification.pending.title");
        counter.textContent = open.length;
        counter.hidden = open.length === 0;
        button.classList.toggle("gm-has-warnings", open.length > 0);
        button.title = title;
        button.setAttribute("aria-label", title + ": " + open.length);

        panel.replaceChildren();
        panel.appendChild(element("strong", null, title + " (" + open.length + ")"));
        if (!open.length) panel.appendChild(element("small", null, translate("gamification.pending.empty")));
        // Puntos retenidos, una vez por bloque
        var held = {};
        open.forEach(function (warning) { held[warning.blockId] = warning.held || 0; });
        var total = Object.keys(held).reduce(function (sum, id) { return sum + held[id]; }, 0);
        if (total) panel.appendChild(element("div", "gm-held", translate("gamification.pending.held", { points: total })));
        open.forEach(function (warning) {
            var block = workspace.getBlockById(warning.blockId);
            var item = element("div", "gm-warning");
            item.appendChild(element("b", null, [warning.topic, blockName(block)].filter(Boolean).join(" · ")));
            item.appendChild(element("span", null, message(warning, block)));
            if (warning.held) item.appendChild(element("small", null, translate("gamification.pending.heldInBlock", { points: warning.held })));
            var view = element("button", "gm-view", translate("gamification.pending.view"));
            view.type = "button";
            view.addEventListener("click", function () {
                var target = workspace.getBlockById(warning.blockId);
                if (!target) return;
                workspace.centerOnBlock(target.id);
                target.select();
            });
            item.appendChild(view);
            panel.appendChild(item);
        });
    }

    function load() {
        var blockIds = workspace.getAllBlocks(false).map(function (block) { return block.id; });
        fetch("/gamification/warnings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ blockIds: blockIds })
        })
            .then(function (response) {
                if (!response.ok) throw new Error("HTTP " + response.status);
                return response.json();
            })
            .then(function (data) {
                warnings = data;
                // Para que cep4fun/reevaluate.js revise tambien los avisos de sesiones anteriores
                window.gmPendingWarnings = data;
                render();
            })
            .catch(function (error) { console.log("Pending warnings not available: " + error.message); });
    }

    // Varios resultados y cambios seguidos se resuelven con una sola consulta
    function refresh() {
        clearTimeout(timer);
        timer = setTimeout(load, 500);
    }

    function createElements() {
        button = element("button");
        button.id = "gm-warnings";
        button.type = "button";
        button.appendChild(element("i", "fa-solid fa-triangle-exclamation"));
        counter = element("span", "gm-count");
        counter.hidden = true;
        button.appendChild(counter);

        panel = element("div", "gm-popup");
        panel.id = "gm-pending";
        panel.hidden = true;
        button.addEventListener("click", function () {
            panel.hidden = !panel.hidden;
            if (panel.hidden) return;
            var progress = document.getElementById("gm-panel");
            if (progress) progress.hidden = true;
            render();
            var box = button.getBoundingClientRect();
            panel.style.top = box.bottom + 8 + "px";
            panel.style.right = Math.max(8, window.innerWidth - box.right) + "px";
        });
        var level = document.getElementById("gm-level");
        if (level) level.addEventListener("click", function () { panel.hidden = true; });

        var score = document.getElementById("points").parentElement;
        score.parentElement.insertBefore(button, score.nextSibling);
        document.body.appendChild(panel);
    }

    createElements();
    socket.on("Gamification", refresh);
    workspace.addChangeListener(function (event) {
        if (event.type !== Blockly.Events.UI) refresh();
    });
    var apply = window.applyTranslations;
    window.applyTranslations = function () {
        apply.apply(this, arguments);
        render();
    };
    load();
})();
