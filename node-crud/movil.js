"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const https = require("https");

const verificarToken = require("./verificarToken");
const todos = verificarToken();

const PUERTO_HTTPS = Number(process.env.HTTPS_PORT) || 3443;

const enRender =
    process.env.RENDER === "true" ||
    Boolean(process.env.RENDER_EXTERNAL_URL);

let httpsListo = false;

function ipLocal() {
    const redes = os.networkInterfaces();

    for (const interfaces of Object.values(redes)) {
        for (const red of interfaces || []) {
            if (
                red.family === "IPv4" &&
                !red.internal &&
                !red.address.startsWith("169.254.")
            ) {
                return red.address;
            }
        }
    }

    return "localhost";
}

function normalizarUrl(valor) {
    if (!valor) return null;

    try {
        const url = new URL(valor);

        if (url.protocol !== "https:" && enRender) {
            console.error("La URL pública debe utilizar HTTPS.");
            return null;
        }

        return url.origin;
    } catch {
        console.error("URL pública inválida:", valor);
        return null;
    }
}

function urlBase() {
    if (enRender) {
        const publica = normalizarUrl(
            process.env.PUBLIC_URL ||
            process.env.RENDER_EXTERNAL_URL
        );

        return publica;
    }

    const publica = normalizarUrl(process.env.PUBLIC_URL);

    if (publica) return publica;

    return `https://${ipLocal()}:${PUERTO_HTTPS}`;
}

function urlEscaner() {
    const base = urlBase();
    const token = process.env.ESCANER_TOKEN || "";

    if (!base) return null;

    return (
        base +
        "/movil.html" +
        (token ? "#t=" + encodeURIComponent(token) : "")
    );
}

function montar(app) {
    app.get(["/conectar-celular", "/movil/info"], todos, (req, res) => {
        res.set({
            "Cache-Control": "no-store, no-cache, must-revalidate",
            "Pragma": "no-cache"
        });

        const token = process.env.ESCANER_TOKEN || "";
        const url = urlEscaner();

        if (!token) {
            return res.status(503).json({
                error: "Falta configurar ESCANER_TOKEN en el servidor."
            });
        }

        if (!url) {
            return res.status(503).json({
                error: "No se pudo determinar la dirección pública del escáner."
            });
        }

        res.json({
            url,
            ips: [{ ip: new URL(url).hostname, nombre: enRender ? "Internet" : "Red local", url }],
            httpsListo: enRender || httpsListo,
            motivo: "faltan los certificados locales.",
            conClave: true,
            https_listo: enRender || httpsListo,
            entorno: enRender ? "Render" : "Local"
        });
    });
}

function iniciarHttps(app) {
    if (enRender) return;

    const dir = process.env.CERT_DIR || path.join(__dirname, "certs");
    const keyPath = process.env.SSL_KEY || path.join(dir, "key.pem");
    const certPath = process.env.SSL_CERT || path.join(dir, "cert.pem");

    let opciones;

    try {
        if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
            console.warn(
                "HTTPS local desactivado: faltan certs/key.pem y certs/cert.pem."
            );
            return;
        }

        opciones = {
            key: fs.readFileSync(keyPath),
            cert: fs.readFileSync(certPath)
        };

        const servidor = https.createServer(opciones, app);

        servidor.on("error", error => {
            httpsListo = false;
            console.error("Error HTTPS local:", error.message);
        });

        servidor.listen(PUERTO_HTTPS, "0.0.0.0", () => {
            httpsListo = true;
            console.log(
                `HTTPS local: https://${ipLocal()}:${PUERTO_HTTPS}`
            );
        });
    } catch (error) {
        httpsListo = false;
        console.error("No se pudo iniciar HTTPS local:", error.message);
    }
}

module.exports = {
    montar,
    iniciarHttps,
    urlEscaner
};