
require("dotenv").config();

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const cors = require("cors");
const rateLimit = require("express-rate-limit");

process.on("unhandledRejection", (reason) => {
    console.error("PROMESA NO MANEJADA:", reason);
});

process.on("uncaughtException", (error) => {
    console.error("EXCEPCION NO CAPTURADA:", error);
    process.exit(1);
});

// JWT
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    if (process.env.NODE_ENV === "production") {
        console.error("Falta configurar JWT_SECRET en Render.");
        process.exit(1);
    }

    process.env.JWT_SECRET = crypto.randomBytes(32).toString("hex");
    console.warn("JWT_SECRET temporal generado.");
}

const esProduccion = process.env.NODE_ENV === "production";
const enRender = Boolean(process.env.RENDER);

const verificarToken = require("./verificarToken");
const todos = verificarToken();

// Validar token del escáner
function claveEscanerValida(req) {
    const esperada = process.env.ESCANER_TOKEN || "";
    const recibida = req.get("x-escaner-token") || "";

    if (!esperada || !recibida) return false;

    const a = Buffer.from(recibida);
    const b = Buffer.from(esperada);

    return a.length === b.length &&
        crypto.timingSafeEqual(a, b);
}

function jwtOClaveEscaner(req, res, next) {
    if (claveEscanerValida(req)) return next();
    return todos(req, res, next);
}

const app = express();

// Configuración Render
if (enRender) {
    app.set("trust proxy", 1);
}

// CORS
const origenesPermitidos = [
    "https://stockupt.app",
    "http://localhost:3000",
    "https://localhost:3443",
    process.env.RENDER_EXTERNAL_URL,
    process.env.PUBLIC_URL,
    ...(process.env.CORS_ORIGINS || "")
        .split(",")
        .map(s => s.trim())
].filter(Boolean);

const redLocal =
    /^https?:\/\/(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/;

function origenPermitido(origin) {
    if (!origin) return true;

    if (origenesPermitidos.includes(origin)) return true;

    if (!esProduccion && redLocal.test(origin)) return true;

    return false;
}

app.use(cors({
    origin: (origin, callback) => {
        if (origenPermitido(origin)) {
            return callback(null, true);
        }

        return callback(new Error("Origen no permitido por CORS"));
    }
}));

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));

// Evitar caché en las consultas del escáner
app.use("/escaneos", (req, res, next) => {
    res.set({
        "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
        "Pragma": "no-cache",
        "Expires": "0"
    });

    next();
});

// Compatibilidad con prefijo /api
app.use((req, res, next) => {
    if (
        req.url.startsWith("/api/") &&
        !req.url.startsWith("/api/status")
    ) {
        req.url = req.url.slice(4);
    }

    next();
});

// Archivos públicos
const carpetaWeb = path.join(__dirname, "..", "wwwroot");

// Resolver archivos HTML sin importar mayúsculas
app.use((req, res, next) => {
    if (
        req.method !== "GET" ||
        !(req.get("accept") || "").includes("text/html")
    ) {
        return next();
    }

    const rutaLimpia = decodeURIComponent(req.path).replace(/^\/+/, "");

    if (!rutaLimpia) return next();

    try {
        const archivos = fs.readdirSync(carpetaWeb);

        const encontrado = archivos.find(f =>
            f.toLowerCase() === rutaLimpia.toLowerCase() ||
            f.toLowerCase() === (rutaLimpia + ".html").toLowerCase()
        );

        if (encontrado && encontrado.toLowerCase().endsWith(".html")) {
            return res.sendFile(path.join(carpetaWeb, encontrado));
        }
    } catch (error) {
        console.error("Error buscando HTML:", error.message);
    }

    next();
});

app.use(express.static(carpetaWeb));

app.get("/", (req, res) => {
    res.sendFile(path.join(carpetaWeb, "index.html"));
});

// Estado API
app.get("/api/status", (req, res) => {
    res.set("Cache-Control", "no-store");

    res.json({
        estado: "conectado",
        mensaje: "API Stock funcionando correctamente",
        entorno: enRender ? "Render" : "Local"
    });
});

// Limitador de autenticación
const limitadorAuth = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        error: "Demasiados intentos, intenta más tarde"
    }
});

// Autenticación
app.use("/auth", limitadorAuth, require("./auth"));
app.use("/crearrouter", limitadorAuth, require("./crearrouter"));

// Rutas protegidas
app.use("/productos", todos, require("./productos"));
app.use("/miembros", todos, require("./miembros"));
app.use("/alertas", todos, require("./alertas"));
app.use("/proyectos", todos, require("./proyectos"));

// Escáner: JWT o clave especial
app.use("/escaneos", jwtOClaveEscaner, require("./Escaneos"));

// Otras rutas
app.use("/proveedores", todos, require("./proveedores"));
app.use("/anaqueles", todos, require("./anaqueles"));
app.use("/historial", todos, require("./Historial"));
app.use("/notasEntrada", todos, require("./notasEntrada"));
app.use("/prestamos", todos, require("./prestamo"));
app.use("/Notas", todos, require("./pdfNota"), require("./Notas"));

// Módulo móvil
const movil = require("./movil");

movil.montar(app);

// Ruta 404
app.use((req, res) => {
    res.status(404).json({
        error: "Ruta no encontrada",
        ruta: req.originalUrl
    });
});

// Manejo de errores
app.use((err, req, res, next) => {
    console.error("ERROR DEL SERVIDOR:", err);

    if (res.headersSent) return next(err);

    const esCors = err.message === "Origen no permitido por CORS";
    const status = esCors ? 403 : (err.status || 500);

    res.status(status).json({
        error: (esCors || !esProduccion || status < 500)
            ? err.message
            : "Error interno del servidor"
    });
});

// Iniciar servidor
const PORT = process.env.PORT || 3000;

const servidor = app.listen(PORT, "0.0.0.0", () => {
    console.log("====================================");
    console.log("       STOCKUP INICIADO");
    console.log("====================================");
    console.log("Puerto:", PORT);
    console.log("Entorno:", enRender ? "RENDER" : "LOCAL");
    console.log("HTTPS:", enRender ? "Administrado por Render" : "Local");
    console.log("Escáner:", process.env.ESCANER_TOKEN ? "Configurado" : "SIN CONFIGURAR");
    console.log("PostgreSQL:", process.env.DATABASE_URL ? "Variable detectada" : "SIN DATABASE_URL");
    console.log("====================================");
});

servidor.on("error", (err) => {
    console.error("Error al iniciar servidor:", err);
    process.exit(1);
});

// HTTPS exclusivamente local
if (!enRender) {
    movil.iniciarHttps(app);
}

// Cierre ordenado
["SIGINT", "SIGTERM"].forEach(signal => {
    process.on(signal, () => {
        console.log(`${signal} recibido, cerrando servidor...`);

        servidor.close(() => {
            console.log("Servidor cerrado.");
            process.exit(0);
        });
    });
});
