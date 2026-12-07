// movil.js - Enlace/QR para el escáner del celular
// En Render: usa la URL pública (HTTPS real) y NO levanta el puerto 3443.
// En tu PC:  usa https://IP-local:3443 con certificado local.
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const https = require("https");

const verificarToken = require("./verificarToken");
const todos = verificarToken();

const PUERTO_HTTPS = Number(process.env.HTTPS_PORT) || 3443;
const enRender = Boolean(process.env.RENDER);

let httpsListo = false;

function ipLocal() {
    const redes = os.networkInterfaces();
    for (const nombre of Object.keys(redes)) {
        for (const r of redes[nombre] || []) {
            if (r.family === "IPv4" && !r.internal) return r.address;
        }
    }
    return "localhost";
}

function urlBase() {
    if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, "");
    if (enRender && process.env.RENDER_EXTERNAL_URL) {
        return process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, "");
    }
    return "https://" + ipLocal() + ":" + PUERTO_HTTPS;
}

function urlEscaner() {
    const token = process.env.ESCANER_TOKEN || "";
    return urlBase() + "/movil.html" + (token ? "#t=" + encodeURIComponent(token) : "");
}

// Rutas auxiliares. Requieren sesión porque la URL incluye la clave del escáner.
function montar(app) {
    app.get("/movil/info", todos, (req, res) => {
        res.set("Cache-Control", "no-store");
        const sinToken = !process.env.ESCANER_TOKEN;
        res.json({
            url: urlEscaner(),
            // En Render siempre hay HTTPS; en local depende del servidor 3443
            https_listo: enRender || httpsListo,
            advertencia: sinToken ? "Falta definir ESCANER_TOKEN en el servidor" : null
        });
    });
}

// Solo para ejecución local
function iniciarHttps(app) {
    if (enRender) return;

    const dir = process.env.CERT_DIR || path.join(__dirname, "certs");
    const keyPath = process.env.SSL_KEY || path.join(dir, "key.pem");
    const certPath = process.env.SSL_CERT || path.join(dir, "cert.pem");

    let opciones = null;

    if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
        opciones = { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
    } else {
        // Certificado autofirmado si está instalado el paquete "selfsigned" (npm i selfsigned)
        try {
            const selfsigned = require("selfsigned");
            const pems = selfsigned.generate(
                [{ name: "commonName", value: ipLocal() }],
                { days: 365, keySize: 2048 }
            );
            opciones = { key: pems.private, cert: pems.cert };
        } catch (e) {
            console.warn("HTTPS local desactivado: no hay certs/key.pem + certs/cert.pem ni el paquete selfsigned.");
            return;
        }
    }

    const servidor = https.createServer(opciones, app);

    servidor.on("error", (err) => {
        httpsListo = false;
        console.error("Error en el servidor HTTPS:", err.message);
    });

    servidor.listen(PUERTO_HTTPS, "0.0.0.0", () => {
        httpsListo = true;
        console.log("HTTPS local: https://" + ipLocal() + ":" + PUERTO_HTTPS);
    });
}

module.exports = { montar, iniciarHttps, urlEscaner };