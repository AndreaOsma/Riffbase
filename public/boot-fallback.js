// Aviso si la app no arranca en 20 s (fuera del HTML para que la CSP no necesite scripts en línea).
window.setTimeout(function () {
  if (window.__studioMounted) return;
  var el = document.getElementById("app");
  if (!el || el.dataset.bootFail) return;
  el.dataset.bootFail = "1";
  el.classList.remove("boot-pending");
  el.innerHTML =
    '<section class="panel" style="max-width:32rem;margin:2rem auto;padding:1.2rem;">' +
    "<h1 style=\"margin-top:0;\">No se pudo cargar el estudio</h1>" +
    '<p style="color:var(--muted);">Recarga la página. Si sigue igual, cierra la pestaña y vuelve a abrir el enlace.</p>' +
    '<button type="button" class="btn btn-primary" id="boot-reload">Recargar</button></section>';
  document.getElementById("boot-reload").addEventListener("click", function () { location.reload(); });
}, 20000);
