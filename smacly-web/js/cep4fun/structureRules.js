// NTD003/NTD004 (herencia). Se reevaluan tras cualquier
// cambio del workspace, porque se corrigen conectando bloques y no solo editando campos.
(function (global) {
    var DEBOUNCE_MS = 2500;

    var inheritanceSignatures = {};
    var pendingCheck = null;

    function statementBlocks(block, input) {
        var result = [];
        for (var child = block.getInputTargetBlock(input); child; child = child.getNextBlock()) result.push(child);
        return result;
    }

    function fatherNames(block, input) {
        var names = [];
        var father = block.getInput(input) ? block.getInputTargetBlock(input) : null;
        while (father) {
            names.push((father.getFieldValue("name") || "").trim());
            var next = father.inputList.find(function (i) { return i.connection; });
            father = next ? next.connection.targetBlock() : null;
        }
        return names;
    }

    // Funciones que "contract" debe implementar (por origen) y las que ya tiene implementadas
    function inheritanceOf(contract, declarations) {
        var result = { ntd003: [], ntd004: [], implemented: [] };
        var visited = {};

        function nameOf(block) { return (block.getFieldValue("name") || "").trim(); }

        statementBlocks(contract, "contract_elements").forEach(function (child) {
            if (child.type === "clause") result.implemented.push(nameOf(child));
        });

        function visit(name) {
            var parent = declarations[name];
            if (!parent || parent === contract || visited[parent.id]) return;
            visited[parent.id] = true;

            if (parent.type === "interface") {
                statementBlocks(parent, "interface_functions").forEach(function (child) {
                    if (child.type === "interface_clausedeclaration") result.ntd003.push(nameOf(child));
                });
                fatherNames(parent, "nameinterfacefather").forEach(visit);
            } else {
                statementBlocks(parent, "contract_elements").forEach(function (child) {
                    if (child.type === "abstract_clausedeclaration") {
                        result.ntd004.push(nameOf(child));
                    } else if (child.type === "clause") {
                        // Una funcion sin cuerpo en el padre se considera abstracta
                        var empty = child.getInputTargetBlock("elements_function") === null;
                        (empty ? result.ntd004 : result.implemented).push(nameOf(child));
                    }
                });
                fatherNames(parent, "namecontractfather").forEach(visit);
            }
        }

        fatherNames(contract, "namecontractfather").forEach(visit);
        return result;
    }

    function evaluateInheritance() {
        var blocks = workspace.getAllBlocks(false).filter(function (b) { return !b.disabled; });
        var declarations = {};
        blocks.forEach(function (b) {
            if (b.type === "interface" || b.type === "contract" || b.type === "abstract_contract") {
                declarations[(b.getFieldValue("name") || "").trim()] = b;
            }
        });

        blocks.forEach(function (contract) {
            if (contract.type !== "contract") return;
            var inheritance = inheritanceOf(contract, declarations);
            [["ntd003", sendPostNtd003], ["ntd004", sendPostNtd004]].forEach(function (rule) {
                var topic = rule[0], send = rule[1];
                var required = inheritance[topic].slice().sort();
                var key = idSession + "|" + contract.id + "|" + topic;
                // Sin nada que implementar y nunca evaluado: no se puntua
                if (required.length === 0 && inheritanceSignatures[key] === undefined) return;

                var implemented = inheritance.implemented.slice().sort();
                var signature = JSON.stringify([required, implemented]);
                if (inheritanceSignatures[key] === signature) return;
                inheritanceSignatures[key] = signature;

                var timestamp = time();
                function entry(name, role) {
                    return { timestamp: timestamp, idSession: idSession, blockId: contract.id, name: name, parent: role };
                }
                send([entry(contract.getFieldValue("name"), "relation")]
                    .concat(required.map(function (n) { return entry(n, "required"); }))
                    .concat(implemented.map(function (n) { return entry(n, "implemented"); })));
            });
        });
    }

    function evaluateWorkspaceStructure() {
        pendingCheck = null;
        evaluateInheritance();
    }

    // Se espera a que el usuario pare de editar para no penalizar codigo a medio construir
    function structureListener(e) {
        if (e == null || e.type === Blockly.Events.UI) return;
        clearTimeout(pendingCheck);
        pendingCheck = setTimeout(evaluateWorkspaceStructure, DEBOUNCE_MS);
    }

    global.structureListener = structureListener;
})(window);
