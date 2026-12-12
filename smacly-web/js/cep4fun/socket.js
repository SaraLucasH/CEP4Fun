var socket = io();

// El servidor solo envia puntos y avisos a la sesion que los provoca
function joinSession() {
    if (typeof idSession !== 'undefined') socket.emit('join', idSession);
}
socket.on('connect', joinSession);

socket.on('Points', (newPoints) => {
    console.log('Points received: ' + newPoints);
    var points = parseInt(document.getElementById('points').innerHTML);
    if (points == NaN) {
        points = 0;
    } else {
        points = newPoints + points;
        if (points < 0) {
            points = 0;
        }
    }
    document.getElementById('points').textContent = points;
});
toastr.options = {
    "closeButton": true,
    "debug": false,
    "newestOnTop": true,
    "progressBar": true,
    "positionClass": "toast-top-right",
    "preventDuplicates": true,
    "onclick": null,
    "timeOut": "15000",
    "extendedTimeOut": "6000",
    "resetTimeoutOnDuplicate": true,
    "showEasing": "swing",
    "showMethod": "fadeIn"
}

// Escuchar por el evento 'mensaje' emitido por el servidor
function showToast(data) {
    const translatedMessage = translate(data.message, data.params);
    if (data.type == 'Warning') {
        toastr.warning(translatedMessage);
    } else if (data.type == 'Info') {
        toastr.info(translatedMessage);
    } else if (data.type == 'Error') {
        toastr.error(translatedMessage);
    }
    else {
        toastr.success(translatedMessage);
    }
}

socket.on('Toasts', function (data) {
    if (data.type && data.message) {
        // Al cargar bloques desde XML los avisos se agrupan en uno (js/cep4fun/evaluateOnLoad.js)
        if (window.holdLoadToast && window.holdLoadToast(data, showToast)) return;
        showToast(data);
    }
});