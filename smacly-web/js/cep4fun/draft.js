// CEP4Fun - borrador del editor: al recargar se recupera lo que habia en pantalla, sin preguntar,
// con los mismos identificadores de bloque (de ellos dependen los avisos y puntos pendientes).
// Vive en sessionStorage: dura lo que la pestana y solo se devuelve al usuario que lo dejo.
(function () {
    var KEY = "cep4fun_draft";
    var userId = null;
    var started = false;

    var user = fetch("/api/sesionActual")
        .then(function (response) { return response.ok ? response.json() : null; })
        .then(function (profile) { userId = (profile && profile.id) || null; return userId; })
        .catch(function () { return null; });

    function read() {
        try {
            return JSON.parse(sessionStorage.getItem(KEY));
        } catch (error) {
            return null;
        }
    }

    function save() {
        if (!userId || !window.workspace) return;
        try {
            if (workspace.getAllBlocks(false).length) {
                sessionStorage.setItem(KEY, JSON.stringify({
                    user: userId,
                    xml: Blockly.Xml.domToText(Blockly.Xml.workspaceToDom(workspace)),
                    name: nombreWorkspaceActual,
                    workspaceId: localStorage.getItem("workspaceIdActual")
                }));
            } else if (started) {
                // Editor vaciado a proposito. Antes de arrancar del todo no se borra nada
                sessionStorage.removeItem(KEY);
            }
        } catch (error) {
            console.error("The draft could not be saved: " + error.message);
        }
    }

    function restore(draft) {
        try {
            workspace.clear();
            Blockly.Xml.appendDomToWorkspace(Blockly.Xml.textToDom(draft.xml), workspace);
        } catch (error) {
            console.error("The draft could not be restored: " + error.message);
            return false;
        }
        // Para que "guardar" siga apuntando al workspace que se estaba editando
        nombreWorkspaceActual = draft.name || "";
        if (draft.workspaceId) localStorage.setItem("workspaceIdActual", draft.workspaceId);
        else localStorage.removeItem("workspaceIdActual");
        checkBlocksAmount();
        if (typeof actualizarNumerosLineasCodigo === "function") actualizarNumerosLineasCodigo();
        return true;
    }

    // cargarWorkspace.js pregunta como empezar cuando no se ha elegido un workspace de la lista
    var ask = window.mostrarModalInicioWorkspace;
    window.mostrarModalInicioWorkspace = function () {
        user.then(function (id) {
            var draft = read();
            if (!(id && draft && draft.user === id && restore(draft))) ask();
            started = true;
        });
    };

    window.addEventListener("pagehide", save);
})();
