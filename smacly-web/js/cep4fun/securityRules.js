// CEP4Fun - eventos de seguridad y de logica/flujo evaluados sobre el codigo Solidity que genera cada funcion.
//  SCE007: llamada externa antes de actualizar el estado (reentrancy, patron checks-effects-interactions)
//  SCE008: valor de retorno de una llamada de bajo nivel sin comprobar (SWC-104)
//  SCE009: tx.origin usado para autenticacion (SWC-115)
//  NTD005: llamada externa o envio de ether dentro de un bucle (SCWE-148)
//  NTD006: bucle cuyo limite es el tamano de un array (SCWE-109)
//  NTD007: valores del bloque usados como azar o comparados por igualdad (SCWE-031)
// Cada regla devuelve true (condicion de error), false (correcto) o null (no aplica a esa funcion).

(function (global) {
    var SECURITY_TOPICS = ["sce007", "sce008", "sce009", "ntd005", "ntd006", "ntd007"];
    var ANALYZED_BLOCKS = ["clause", "modifier", "contract_constructor", "receive_function", "fallback_function"];
    var DEBOUNCE_MS = 1500;
    var BLOCK_VALUE = /\b(?:block\s*\.\s*(?:timestamp|difficulty|prevrandao|blockhash)|now|blockhash)\b/;

    var EXTERNAL_CALL = /\.\s*(call|send|transfer|delegatecall)\s*(?:\.\s*value\s*\([^()]*\)\s*)?\(/;
    var LOW_LEVEL_CALL = /\.\s*(call|send|delegatecall|staticcall)\s*(?:\.\s*value\s*\([^()]*\)\s*)?\(/;

    // Quita comentarios, vacia los textos y elimina las opciones {value: ..} de las llamadas
    function cleanCode(code) {
        return String(code || "")
            .replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
                function (m) { return m.charAt(0) === "/" ? " " : '""'; })
            .replace(/\.\s*(call|send|delegatecall|staticcall)\s*\{[^{}]*\}/g, ".$1");
    }

    function closingIndex(text, openIndex, open, close) {
        var depth = 0;
        for (var i = openIndex; i < text.length; i++) {
            if (text[i] === open) depth++;
            else if (text[i] === close && --depth === 0) return i;
        }
        return text.length;
    }

    // blockToCode incluye tambien los bloques siguientes: solo interesa la primera unidad
    function splitUnit(code) {
        var open = code.indexOf("{");
        if (open < 0) return { header: code, body: "" };
        return { header: code.slice(0, open), body: code.slice(open + 1, closingIndex(code, open, "{", "}")) };
    }

    function statementsOf(body) {
        return body.split(/[;{}]/).map(function (s) { return s.trim(); }).filter(Boolean);
    }

    // Separa "if (cond) resto" en sus dos partes
    function splitCondition(statement) {
        var match = /^(?:else\s+)?(if|while|require|assert)\s*\(/.exec(statement);
        if (!match) return { keyword: null, condition: "", rest: statement.replace(/^else\s+/, "") };
        var open = match[0].length - 1;
        var close = closingIndex(statement, open, "(", ")");
        return { keyword: match[1], condition: statement.slice(open + 1, close), rest: statement.slice(close + 1).trim() };
    }

    function conditionsOf(code) {
        var result = [];
        var regex = /\b(?:if|while|require|assert)\s*\(/g;
        var match;
        while ((match = regex.exec(code)) !== null) {
            var open = match.index + match[0].length - 1;
            result.push(code.slice(open + 1, closingIndex(code, open, "(", ")")));
        }
        return result;
    }

    // Parametros y variables locales. Los punteros "storage" no cuentan: escribir en ellos cambia el estado
    function localNames(unit) {
        var names = {};
        var regex = /\b(?:u?int\d*|bool|address(?:\s+payable)?|bytes\d*|string|[A-Z]\w*)(?:\s*\[[^\]]*\])*(?:\s+(memory|calldata|storage|payable))?\s+([A-Za-z_]\w*)/g;
        var text = unit.header + ";" + unit.body;
        var match;
        while ((match = regex.exec(text)) !== null) {
            if (match[1] !== "storage") names[match[2]] = true;
        }
        return names;
    }

    function writesState(statement, locals) {
        var parts = splitCondition(statement);
        var text = parts.keyword ? parts.rest : statement.replace(/^else\s+/, "");
        var match = /^(?:(?:delete|\+\+|--)\s*)([A-Za-z_]\w*)/.exec(text)
            || /^([A-Za-z_]\w*)(?:\s*\[[^\[\]]*(?:\[[^\[\]]*\][^\[\]]*)*\]|\s*\.\s*(?!push\b|pop\b)[A-Za-z_]\w*(?!\s*\())*\s*(?:(?:\+|-|\*|\/|%|\||&|\^|<<|>>)?=(?![=>])|\+\+|--|\.\s*(?:push|pop)\s*\()/.exec(text);
        return !!match && !locals[match[1]];
    }

    function checkReentrancy(unit) {
        var statements = statementsOf(unit.body);
        var first = -1;
        for (var i = 0; i < statements.length; i++) {
            if (EXTERNAL_CALL.test(statements[i])) { first = i; break; }
        }
        if (first < 0) return null;
        var locals = localNames(unit);
        return statements.slice(first + 1).some(function (s) { return writesState(s, locals); });
    }

    function checkUncheckedCall(unit) {
        var statements = statementsOf(unit.body);
        var applies = false;
        for (var i = 0; i < statements.length; i++) {
            if (!LOW_LEVEL_CALL.test(statements[i])) continue;
            applies = true;
            var parts = splitCondition(statements[i]);
            if (parts.keyword && LOW_LEVEL_CALL.test(parts.condition)) continue;
            var text = parts.rest;
            if (/^return\b/.test(text)) continue;

            var left = text.slice(0, text.search(LOW_LEVEL_CALL));
            var assignment = /^([\s\S]*?[^=!<>])=(?!=)/.exec(left);
            if (!assignment) return true;
            var target = assignment[1].trim();
            if (target.charAt(0) === "(") target = target.slice(1).split(",")[0].replace(/\)\s*$/, "");
            var name = (/([A-Za-z_]\w*)\s*$/.exec(target) || [])[1];
            if (!name) return true;

            var later = statements.slice(i + 1).join(";\n");
            var used = new RegExp("\\b" + name + "\\b");
            var checked = conditionsOf(later).some(function (c) { return used.test(c); })
                || new RegExp("\\breturn\\b[^;\\n]*\\b" + name + "\\b").test(later);
            if (!checked) return true;
        }
        return applies ? false : null;
    }

    function checkTxOrigin(unit) {
        var applies = false;
        var broken = conditionsOf(unit.header + "{" + unit.body).some(function (condition) {
            if (/(tx\.origin|msg\.sender)\s*[!=]=|[!=]=\s*(tx\.origin|msg\.sender)/.test(condition)) applies = true;
            // tx.origin == msg.sender es una comprobacion legitima (el llamante no es un contrato)
            var rest = condition.replace(/tx\.origin\s*[!=]=\s*msg\.sender|msg\.sender\s*[!=]=\s*tx\.origin/g, "");
            return /tx\.origin\s*[!=]=|[!=]=\s*tx\.origin/.test(rest);
        });
        return broken ? true : (applies ? false : null);
    }

    // Bucles for, while y do-while (el "while" final de un do queda como bucle sin cuerpo)
    function loopsOf(body) {
        var loops = [];
        var regex = /\b(for|while)\s*\(|\bdo\s*(?=\{)/g;
        var match;
        while ((match = regex.exec(body)) !== null) {
            var header = "";
            var start = match.index + match[0].length;
            if (match[1]) {
                var close = closingIndex(body, start - 1, "(", ")");
                header = body.slice(start, close);
                start = close + 1;
            }
            var rest = body.slice(start).replace(/^\s+/, "");
            loops.push({
                condition: match[1] === "for" ? (header.split(";")[1] || "") : header,
                body: rest.charAt(0) === "{" ? rest.slice(1, closingIndex(rest, 0, "{", "}")) : rest.split(";")[0]
            });
        }
        return loops;
    }

    function checkCallInLoop(unit) {
        var loops = loopsOf(unit.body);
        if (!loops.length) return null;
        return loops.some(function (loop) { return EXTERNAL_CALL.test(loop.body); });
    }

    // El limite depende de un .length (directo o guardado en una variable) sin un tope numerico adicional
    function checkUnboundedLoop(unit) {
        var loops = loopsOf(unit.body);
        if (!loops.length) return null;
        var lengths = ["\\.\\s*length\\b"];
        var regex = /\b([A-Za-z_]\w*)\s*=\s*[A-Za-z_][\w.\[\]]*\.\s*length\s*(?=[;{}]|$)/g;
        var match;
        while ((match = regex.exec(unit.body)) !== null) lengths.push("\\b" + match[1] + "\\b");
        var usesLength = new RegExp(lengths.join("|"));

        return loops.some(function (loop) {
            if (!usesLength.test(loop.condition)) return false;
            return !loop.condition.split("&&").some(function (part) {
                return !usesLength.test(part) && /<=?\s*\d+\b|\b\d+\s*>=?/.test(part);
            });
        });
    }

    // Comparar el tiempo con < o > (plazos) es legitimo; usarlo como azar o con == / != no lo es
    function checkBlockValues(unit) {
        if (!BLOCK_VALUE.test(unit.header + unit.body)) return null;
        var sources = [BLOCK_VALUE.source];
        var uses = function (text) { return new RegExp(sources.join("|")).test(text); };
        var statements = statementsOf(unit.body);
        statements.forEach(function (statement) {
            var assignment = /([A-Za-z_]\w*)\s*=(?!=)([\s\S]*)$/.exec(statement);
            if (assignment && uses(assignment[2])) sources.push("\\b" + assignment[1] + "\\b");
        });

        if (statements.some(function (s) { return s.indexOf("%") >= 0 && uses(s); })) return true;

        var hash = /\b(?:keccak256|sha256|sha3|ripemd160)\s*\(/g;
        var match;
        while ((match = hash.exec(unit.body)) !== null) {
            var open = match.index + match[0].length - 1;
            if (uses(unit.body.slice(open + 1, closingIndex(unit.body, open, "(", ")")))) return true;
        }

        return conditionsOf(unit.header + "{" + unit.body).some(function (condition) {
            return condition.split(/&&|\|\|/).some(function (part) { return /[!=]=/.test(part) && uses(part); });
        });
    }

    function analyzeSecurity(code) {
        var unit = splitUnit(cleanCode(code));
        return {
            sce007: checkReentrancy(unit),
            sce008: checkUncheckedCall(unit),
            sce009: checkTxOrigin(unit),
            ntd005: checkCallInLoop(unit),
            ntd006: checkUnboundedLoop(unit),
            ntd007: checkBlockValues(unit)
        };
    }

    var lastStates = {};
    var pendingCheck = null;

    function isPending(blockId, topic) {
        return (global.gmPendingWarnings || []).some(function (warning) {
            return warning.blockId === blockId && warning.topic === topic.toUpperCase();
        });
    }

    function evaluateWorkspaceSecurity() {
        pendingCheck = null;
        workspace.getAllBlocks(false).forEach(function (block) {
            if (ANALYZED_BLOCKS.indexOf(block.type) < 0 || block.disabled) return;
            var results;
            try {
                results = analyzeSecurity(SolidityGenerator.blockToCode(block));
            } catch (error) {
                console.error("Security rules: " + error.message);
                return;
            }
            SECURITY_TOPICS.forEach(function (topic) {
                var key = block.id + "|" + topic;
                var state = results[topic] === true ? 1 : 0;
                // No aplica y nunca estuvo roto: no se puntua. Un aviso pendiente de antes de recargar
                // cuenta como roto, para poder cerrarlo si se ha quitado el codigo que lo provocaba
                if (results[topic] === null && lastStates[key] !== 1 && !isPending(block.id, topic)) return;
                if (lastStates[key] === state) return;
                lastStates[key] = state;
                buildHttpPost(topic, new LogEventSecurity(block, topic, state), "/event-state/" + topic);
            });
        });
    }

    // Se espera a que el usuario pare de editar para no penalizar codigo a medio construir
    function securityListener(e) {
        if (e == null || e.type === Blockly.Events.UI) return;
        clearTimeout(pendingCheck);
        pendingCheck = setTimeout(evaluateWorkspaceSecurity, DEBOUNCE_MS);
    }

    global.analyzeSecurity = analyzeSecurity;
    global.securityListener = securityListener;
})(typeof window !== "undefined" ? window : module.exports);
