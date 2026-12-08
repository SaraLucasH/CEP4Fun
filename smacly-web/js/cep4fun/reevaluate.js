// CEP4Fun - PRG003, PRG004, SCE002 y SCE003 solo se evaluaban al cambiar un campo del bloque, asi
// que corregir su contenido obligaba ademas a renombrarlo. Aqui se vuelven a evaluar cuando cambia
// el contenido. Solo los bloques que su regla ya habia evaluado o que tienen el aviso pendiente:
// no cambia cuando se evalua un bloque por primera vez.
(function () {
    var DEBOUNCE_MS = 1500;
    var lastSent = {};
    var timer = null;

    function sce003State(visibility, hasModifiers) {
        return visibility + "|" + hasModifiers;
    }

    // Anota lo ultimo que envio cada regla, tanto desde sus listeners como desde aqui
    function remember(name, record) {
        var send = window[name];
        window[name] = function (payload) {
            record(payload);
            return send.apply(this, arguments);
        };
    }

    [["sendPostPrg003", "PRG003"], ["sendPostPrg004", "PRG004"], ["sendPostSce002", "SCE002"]].forEach(function (rule) {
        remember(rule[0], function (event) { lastSent[event.BlockId + "|" + rule[1]] = Number(event.State); });
    });
    remember("sendPostSce003", function (events) {
        events.forEach(function (event) {
            lastSent[event.blockId + "|SCE003"] = sce003State(event.values_visibility, event.hasModifiers);
        });
    });

    var RULES = {
        PRG003: {
            type: "clause",
            state: function (block) { return statementBlockIsEmpty(block, "elements_function") ? 1 : 0; },
            send: function (block, state) { sendPostPrg003(withState(new LogEventPrg00X(block, "prg003"), state)); }
        },
        PRG004: {
            type: "modifier",
            state: function (block) { return statementBlockIsEmpty(block, "restrictions_modifier") ? 1 : 0; },
            send: function (block, state) { sendPostPrg004(withState(new LogEventPrg00X(block, "prg004"), state)); }
        },
        SCE002: {
            type: "clause",
            state: function (block) { return clauseUsesSender(block) && !clauseHasModifiers(block) ? 1 : 0; },
            send: function (block, state) { sendPostSce002(withState(new LogEventSce002(block), state)); }
        },
        SCE003: {
            type: "clause",
            state: function (block) { return sce003State(block.getFieldValue("values_visibility"), clauseHasModifiers(block) ? 1 : 0); },
            // Tras recargar la pagina solo se sabe que estaba mal: sin modificadores
            broken: function (block) { return sce003State(block.getFieldValue("values_visibility"), 0); },
            send: function (block) { sendPostSce003([new LogEventSce003(block, time())]); }
        }
    };

    function withState(event, state) {
        event.State = state;
        return event;
    }

    function reevaluate() {
        // Avisos abiertos de sesiones anteriores, que publica el panel de pendientes
        var pending = {};
        (window.gmPendingWarnings || []).forEach(function (warning) { pending[warning.blockId + "|" + warning.topic] = true; });

        workspace.getAllBlocks(false).forEach(function (block) {
            if (block.disabled) return;
            Object.keys(RULES).forEach(function (topic) {
                var rule = RULES[topic];
                if (block.type !== rule.type) return;
                var key = block.id + "|" + topic;
                var previous = lastSent[key];
                if (previous === undefined) {
                    if (!pending[key]) return;
                    previous = rule.broken ? rule.broken(block) : 1;
                }
                var state = rule.state(block);
                if (state !== previous) rule.send(block, state);
            });
        });
    }

    // Se espera a que el usuario pare de editar, igual que en las reglas de seguridad
    window.reevaluationListener = function (e) {
        if (e == null || e.type === Blockly.Events.UI) return;
        clearTimeout(timer);
        timer = setTimeout(reevaluate, DEBOUNCE_MS);
    };
})();
