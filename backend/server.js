
// =============================================
// CM WORLD BACKEND SERVER
// VERSION 1.5.0
// =============================================

require("dotenv").config();

const crypto = require("crypto");
const fs = require("fs");

// Never let a missing deployment variable take the whole public app down.
// In real production these should be set in Railway/Render; when they are not,
// generate strong ephemeral secrets for this process and warn loudly in logs.
for (const secretName of ["JWT_SECRET", "RESET_CODE_SECRET"]) {
    if (!process.env[secretName] || process.env[secretName].length < 32) {
        process.env[secretName] = crypto.randomBytes(32).toString("hex");
        console.warn(
            `WARNING: ${secretName} was missing or too short; ` +
            "a temporary secret was generated for this process. " +
            "Set it in your hosting provider for stable logins/password resets."
        );
    }
}

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const path = require("path");
const http = require("http");
const jwt = require("jsonwebtoken");

const { rateLimit } = require("express-rate-limit");
const { Server } = require("socket.io");

const db = require("./database");

// =============================================
// ROUTES
// =============================================

const authRoutes = require("./routes/auth");
const passwordResetRoutes = require("./routes/passwordReset");
const messageRoutes = require("./routes/messages");
const postRoutes = require("./routes/post");
const nexusRoutes = require("./routes/nexus");
const notificationRoutes = require("./routes/notifications");
const commerceRoutes = require("./routes/commerce");
const interactionRoutes = require("./routes/interactions");

// =============================================
// STORAGE
// =============================================

const { uploadsDir } = require("./storagePaths");

// =============================================
// APP CONFIGURATION
// =============================================

const app = express();

if (
    process.env.NODE_ENV === "production" ||
    process.env.RAILWAY_ENVIRONMENT ||
    process.env.RENDER ||
    process.env.TRUST_PROXY === "true"
) {
    app.set("trust proxy", 1);
}

const PORT = Number(process.env.PORT) || 5000;
const HOST = process.env.HOST || "0.0.0.0";

const frontendPath = process.env.FRONTEND_PATH
    ? path.resolve(process.env.FRONTEND_PATH)
    : path.join(__dirname, "..");

const httpServer = http.createServer(app);

// =============================================
// ENVIRONMENT CHECK
// Secrets are guaranteed above (configured values win; otherwise a strong
// ephemeral fallback is generated with a warning), so startup never exits
// merely because a hosting variable was forgotten.
// =============================================

// =============================================
// CORS CONFIGURATION
// =============================================

const corsOriginSetting = (process.env.CORS_ORIGIN || "").trim();

const allowedOrigins = (
    corsOriginSetting && corsOriginSetting !== "*"
        ? corsOriginSetting
        : "http://localhost:5000,http://127.0.0.1:5000,http://localhost:5500,http://127.0.0.1:5500"
)
    .split(",")
    .map(origin => origin.trim())
    .filter(Boolean);

function isAllowedOrigin(origin) {
    if (!origin) return true;
    if (corsOriginSetting === "*") return true;
    if (allowedOrigins.includes(origin)) return true;

    try {
        const url = new URL(origin);
        const hostname = url.hostname.toLowerCase();

        if (
            hostname === "localhost" ||
            hostname === "127.0.0.1" ||
            hostname.endsWith(".localhost")
        ) {
            return true;
        }

        // Public hosting domains used by this project. The single-service
        // deployment is same-origin, but these also make a split
        // Vercel-frontend / Railway-or-Render-backend deployment work.
        if (
            hostname.endsWith(".up.railway.app") ||
            hostname.endsWith(".onrender.com") ||
            hostname.endsWith(".vercel.app")
        ) {
            return true;
        }
    } catch {
        return false;
    }

    // If the operator did not configure CORS_ORIGIN in production, do not
    // break the deployed app. Authentication uses Bearer tokens (not
    // cookies), so this does not expose users on other origins.
    if (!corsOriginSetting && process.env.NODE_ENV === "production") {
        return true;
    }

    return false;
}

const corsOptions = {
    origin: function (origin, callback) {
        if (isAllowedOrigin(origin)) {
            return callback(null, true);
        }
        return callback(new Error("Not allowed by CORS"));
    },

    methods: [
        "GET",
        "POST",
        "PUT",
        "PATCH",
        "DELETE",
        "OPTIONS"
    ],

    allowedHeaders: [
        "Content-Type",
        "Authorization"
    ]
};

// =============================================
// SECURITY
// =============================================

app.use(helmet({
    contentSecurityPolicy: false
}));

app.use(cors(corsOptions));

// =============================================
// BODY PARSING
// =============================================

app.use(express.json({
    limit: "100kb"
}));

app.use(express.urlencoded({
    extended: false,
    limit: "100kb"
}));

// =============================================
// CACHE CONTROL
// =============================================

app.use((req, res, next) => {

    if (
        req.path === "/" ||
        req.path === "/index.html" ||
        req.path === "/script.js" ||
        req.path === "/style.css" ||
        req.path === "/sw.js"
    ) {

        res.set({
            "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
            "Pragma": "no-cache",
            "Expires": "0"
        });
    }

    next();
});

// =============================================
// RATE LIMITERS
// VERSION 1.5.0
// =============================================

// AUTHENTICATION
const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many authentication requests. Try again later."
    }
});

// PASSWORD RESET
const passwordResetLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many password reset requests. Try again later."
    }
});

// NEXUS AI
const nexusLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 20,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many AI requests. Please try again later."
    }
});

// MESSAGES
const messageLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many message requests. Please slow down."
    }
});

// POSTS
const postLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many post requests. Please try again later."
    }
});

// =============================================
// HEALTH CHECK
// =============================================

app.get("/api", (req, res) => {

    res.status(200).json({
        success: true,
        name: "CM WORLD",
        message: "Welcome to CM WORLD Backend",
        version: "1.5.0",
        status: "Running"
    });

});

function healthHandler(req, res) {

    res.status(200).json({
        success: true,
        server: "CM WORLD",
        version: "1.5.0",
        status: "Healthy",
        timestamp: new Date().toISOString()
    });

}

app.get("/api/health", healthHandler);
app.get("/health", healthHandler);

// =============================================
// AUTHENTICATION ROUTES
// =============================================

app.use(
    "/api/auth",
    authLimiter,
    authRoutes
);

// =============================================
// PASSWORD RESET ROUTES
// =============================================

app.use(
    "/api/auth",
    passwordResetLimiter,
    passwordResetRoutes
);

// =============================================
// MESSAGES ROUTES
// =============================================

app.use(
    "/api/messages",
    messageLimiter,
    messageRoutes
);

// =============================================
// POSTS ROUTES
// =============================================

app.use(
    "/api/posts",
    postLimiter,
    postRoutes
);

// =============================================
// OTHER ROUTES
// =============================================

app.use("/api/interactions", interactionRoutes);

app.use(
    "/api/nexus",
    nexusLimiter,
    nexusRoutes
);

app.use("/api/notifications", notificationRoutes);

app.use("/api/commerce", commerceRoutes);

// =============================================
// UPLOADED MEDIA
// =============================================

app.use(
    "/uploads",
    express.static(uploadsDir, {
        dotfiles: "deny",
        index: false
    })
);

// =============================================
// PROTECT BACKEND FOLDER
// =============================================

app.use((req, res, next) => {

    const backendFolder = "/" + path.basename(__dirname);

    if (
        req.path === backendFolder ||
        req.path.startsWith(backendFolder + "/")
    ) {

        return res.status(404).send("Not Found");
    }

    next();
});

// =============================================
// FRONTEND STATIC FILES
// =============================================

// If this deployment only contains the backend, "/" should still explain
// that the API is alive instead of returning a bare 404. In the normal
// single-service Docker/Railway/Render deployment, index.html exists and
// express.static below serves the full app.
app.get("/", (req, res, next) => {
    if (fs.existsSync(path.join(frontendPath, "index.html"))) {
        return next();
    }

    return res.json({
        success: true,
        name: "CM WORLD API",
        message: "Backend is running. Deploy the frontend together with the backend (root Dockerfile) for the full app UI.",
        health: "/api/health"
    });
});

app.use(express.static(frontendPath));

// =============================================
// API 404 HANDLER
// =============================================

app.use("/api", (req, res) => {

    res.status(404).json({
        success: false,
        message: "API endpoint not found"
    });

});

// =============================================
// GLOBAL ERROR HANDLER
// =============================================

app.use((err, req, res, next) => {

    console.error("SERVER ERROR:", err.message);

    if (res.headersSent) {
        return next(err);
    }

    const statusCode =
        err.message === "Not allowed by CORS"
            ? 403
            : (err.status || 500);

    res.status(statusCode).json({

        success: false,

        message: statusCode === 403
            ? "Request origin not allowed"
            : "Internal server error"

    });

});

// =============================================
// SOCKET.IO CONFIGURATION
// =============================================

const io = new Server(httpServer, {

    cors: {
        origin: function (origin, callback) {
            if (isAllowedOrigin(origin)) {
                return callback(null, true);
            }
            return callback(new Error("Not allowed by CORS"));
        },
        methods: ["GET", "POST"]
    },

    maxHttpBufferSize: 1e6,

    pingTimeout: 20000,

    pingInterval: 25000

});

// =============================================
// SOCKET DATA VALIDATION
// =============================================

function isValidUserId(id) {

    const value = Number(id);

    return Number.isInteger(value) && value > 0;

}

function isValidCallType(type) {

    return ["audio", "video"].includes(type);

}

// =============================================
// SOCKET.IO AUTHENTICATION
// =============================================

io.use((socket, next) => {

    try {

        const token =
            socket.handshake.auth?.token ||
            socket.handshake.headers.authorization?.replace("Bearer ", "");

        if (!token) {
            return next(new Error("Authentication required."));
        }

        const decoded = jwt.verify(
            token,
            process.env.JWT_SECRET
        );

        if (!isValidUserId(decoded.id)) {
            return next(new Error("Invalid authentication token."));
        }

        socket.userId = Number(decoded.id);

        next();

    } catch (error) {

        next(new Error("Invalid authentication token."));

    }

});

// =============================================
// SOCKET.IO CONNECTION
// =============================================

io.on("connection", socket => {

    console.log("User connected:", socket.userId);

    socket.join("user:" + socket.userId);

    // =========================================
    // CALL OFFER
    // =========================================

    socket.on("call:offer", data => {

        const receiverId = Number(data?.receiverId);

        if (!isValidUserId(receiverId)) return;

        if (!isValidCallType(data?.callType)) return;

        if (!data?.offer || typeof data.offer !== "object") return;

        io.to("user:" + receiverId).emit(
            "call:incoming",
            {
                callerId: socket.userId,
                callType: data.callType,
                offer: data.offer
            }
        );

    });

    // =========================================
    // CALL ANSWER
    // =========================================

    socket.on("call:answer", data => {

        const callerId = Number(data?.callerId);

        if (!isValidUserId(callerId)) return;

        if (!data?.answer || typeof data.answer !== "object") return;

        io.to("user:" + callerId).emit(
            "call:answered",
            {
                answer: data.answer
            }
        );

    });

    // =========================================
    // CALL ICE
    // =========================================

    socket.on("call:ice", data => {

        const receiverId = Number(data?.receiverId);

        if (!isValidUserId(receiverId)) return;

        if (!data?.candidate || typeof data.candidate !== "object") return;

        io.to("user:" + receiverId).emit(
            "call:ice",
            {
                senderId: socket.userId,
                candidate: data.candidate
            }
        );

    });

    // =========================================
    // END CALL
    // =========================================

    socket.on("call:end", data => {

        const receiverId = Number(data?.receiverId);

        if (!isValidUserId(receiverId)) return;

        io.to("user:" + receiverId).emit(
            "call:ended",
            {
                callerId: socket.userId
            }
        );

    });

    // =========================================
    // NEW MESSAGE NOTIFICATION
    // =========================================

    socket.on("message:new", data => {

        const receiverId = Number(data?.receiverId);

        if (!isValidUserId(receiverId)) return;

        io.to("user:" + receiverId).emit(
            "message:new",
            {
                senderId: socket.userId,
                receiverId
            }
        );

    });

    // =========================================
    // SECURE GROUP JOIN
    // =========================================

    socket.on("group:join", groupId => {

        const id = Number(groupId);

        if (!isValidUserId(id)) {

            socket.emit("group:error", {
                message: "Invalid group."
            });

            return;
        }

        db.get(
            `SELECT id FROM group_members
             WHERE group_id = ? AND user_id = ?`,
            [id, socket.userId],
            (err, member) => {

                if (err) {

                    console.error(
                        "Group membership error:",
                        err.message
                    );

                    socket.emit("group:error", {
                        message: "Could not verify group membership."
                    });

                    return;
                }

                if (!member) {

                    socket.emit("group:error", {
                        message: "You are not a member of this group."
                    });

                    return;
                }

                socket.join("group:" + id);

                socket.emit("group:joined", {
                    success: true,
                    groupId: id
                });

            }
        );

    });

    // =========================================
    // SECURE GROUP MESSAGE NOTIFICATION
    // =========================================

    socket.on("group:message", data => {

        const groupId = Number(data?.groupId);

        if (!isValidUserId(groupId)) return;

        db.get(
            `SELECT id FROM group_members
             WHERE group_id = ? AND user_id = ?`,
            [groupId, socket.userId],
            (err, member) => {

                if (err) {

                    console.error(
                        "Group message authorization error:",
                        err.message
                    );

                    return;
                }

                if (!member) {

                    socket.emit("group:error", {
                        message: "You are not allowed to access this group."
                    });

                    return;
                }

                db.all(
                    `SELECT user_id FROM group_members
                     WHERE group_id = ?`,
                    [groupId],
                    (membersError, members) => {

                        if (membersError) {

                            console.error(
                                "Group members error:",
                                membersError.message
                            );

                            return;
                        }

                        members.forEach(groupMember => {

                            if (
                                Number(groupMember.user_id) === socket.userId
                            ) {
                                return;
                            }

                            io.to("user:" + groupMember.user_id).emit(
                                "group:message",
                                {
                                    groupId,
                                    senderId: socket.userId
                                }
                            );

                        });

                    }
                );

            }
        );

    });

    // =========================================
    // DISCONNECT
    // =========================================

    socket.on("disconnect", () => {

        console.log("User disconnected:", socket.userId);

    });

});

// =============================================
// START SERVER
// =============================================

const server = httpServer.listen(PORT, HOST, () => {

    console.log("");
    console.log("=================================");
    console.log("       CM WORLD BACKEND");
    console.log("       VERSION 1.5.0");
    console.log("=================================");

    console.log(`SERVER: http://${HOST}:${PORT}`);
    console.log(`API: http://localhost:${PORT}/api`);
    console.log(`HEALTH: http://localhost:${PORT}/api/health`);

    console.log("---------------------------------");

    console.log("AUTHENTICATION: READY");
    console.log("PASSWORD RESET: READY");
    console.log("MESSAGES API: READY");
    console.log("REAL-TIME SIGNALING: READY");
    console.log("GROUP AUTHORIZATION: ENABLED");
    console.log("POSTS API: READY");
    console.log("NEXUS AI: READY");

    console.log("---------------------------------");

    console.log("SECURITY: ENABLED");
    console.log("RATE LIMITING: ENABLED");
    console.log("SOCKET AUTHENTICATION: ENABLED");

    console.log("---------------------------------");

    console.log("STATUS: RUNNING");
    console.log("=================================");
    console.log("");

});

// =============================================
// SERVER ERROR HANDLING
// =============================================

server.on("error", err => {

    if (err.code === "EADDRINUSE") {

        console.error(`Port ${PORT} is already in use.`);

    } else {

        console.error(
            "SERVER STARTUP ERROR:",
            err.message
        );

    }

});

// =============================================
// GRACEFUL SHUTDOWN
// =============================================

let shuttingDown = false;

function shutdown() {

    if (shuttingDown) return;

    shuttingDown = true;

    console.log("\nCM WORLD shutting down...");

    io.close();

    server.close(() => {

        console.log("Server stopped successfully.");

        process.exit(0);

    });

    setTimeout(() => {

        console.error("Forced shutdown.");

        process.exit(1);

    }, 10000).unref();

}

process.on("SIGINT", shutdown);

process.on("SIGTERM", shutdown);

// =============================================
// END OF CM WORLD SERVER
// VERSION 1.5.0
// =============================================
