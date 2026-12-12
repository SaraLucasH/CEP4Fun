// CEP4Fun - DEP001, SYE001-004, SCE002, SCE003, SCE005, SCE006, NTD002, PRG003 y PRG004 solo se
// evaluaban al editar un campo, asi que lo que entra ya montado (importar un XML, abrir un workspace
// guardado o recuperar el borrador) quedaba sin evaluar hasta tocarlo. Aqui se evalua una vez al
// cargarlo, con las mismas funciones de cada regla y un evento de cambio de campo simulado.
(function () {
    var DEBOUNCE_MS = 2000;
    var timer = null;

    function fieldChange(block) {
        return { type: Blockly.Events.CHANGE, element: "field", blockId: block.id };
    }

    function evaluateLoaded() {
        timer = null;
        var blocks = workspace.getAllBlocks(false).filter(function (block) { return !block.disabled; });
        var of = function (type) { return blocks.filter(function (block) { return block.type === type; }); };

        of("version").forEach(function (block) {
            dep001_sye001Listener(fieldChange(block));
            sce005Listener(fieldChange(block));
        });
        of("casting_expression").forEach(function (block) { sce005Listener(fieldChange(block)); });

        var clauses = of("clause");
        // NTD002 y SCE003 se envian en lote: basta una llamada
        if (clauses.length) ntd002_sce003_Listener(fieldChange(clauses[0]));
        clauses.concat(of("modifier")).forEach(function (block) { prg003_prg004_Listener(fieldChange(block)); });
        clauses.forEach(function (block) { sce002Listener(fieldChange(block)); });
        of("personalized_expression").forEach(function (block) { sce006Listener(fieldChange(block)); });

        [["interface", sye002Listener], ["library", sye003Listener], ["contract", sye004Listener]].forEach(function (rule) {
            var first = of(rule[0])[0];
            if (first) rule[1](fieldChange(first));
        });
    }

    // Cargar un contrato con muchos avisos no debe llenar la pantalla de avisos emergentes: los que
    // llegan justo despues de cargar se agrupan en uno. Los paneles de pendientes siguen listandolos
    var HOLD_MS = 10000;   // tiempo maximo tras cargar durante el que se agrupan
    var QUIET_MS = 2500;   // sin nuevos avisos durante este tiempo, se muestra el resumen
    var holdUntil = 0;
    var held = [];
    var quietTimer = null;
    var show = null;

    function flush() {
        quietTimer = null;
        var toasts = held;
        held = [];
        if (toasts.length === 1 && show) {
            show(toasts[0]);
        } else if (toasts.length > 1) {
            toastr.warning(translate("toasts.loadedWarnings", { count: toasts.length }), "", {
                onclick: function () {
                    var panel = document.getElementById("gm-warnings");
                    if (panel) panel.click();
                }
            });
        }
    }

    // Devuelve true si el aviso se queda retenido para el resumen
    window.holdLoadToast = function (data, showToast) {
        if (Date.now() > holdUntil) return false;
        show = showToast;
        held.push(data);
        clearTimeout(quietTimer);
        quietTimer = setTimeout(flush, QUIET_MS);
        return true;
    };

    function schedule() {
        holdUntil = Date.now() + HOLD_MS;
        clearTimeout(timer);
        timer = setTimeout(evaluateLoaded, DEBOUNCE_MS);
    }

    // Por aqui entran los bloques desde XML. Arrastrar desde la caja de herramientas no pasa por aqui
    ["appendDomToWorkspace", "domToWorkspace"].forEach(function (name) {
        var original = Blockly.Xml[name];
        Blockly.Xml[name] = function (xml, target) {
            var result = original.apply(this, arguments);
            if (window.workspace && target === window.workspace) schedule();
            return result;
        };
    });
})();
