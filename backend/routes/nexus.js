const express = require("express");
const authMiddleware = require("../middleware/authMiddleware");

const router = express.Router();

router.get("/health", authMiddleware, async (req, res) => {
    try {
        const baseUrl = process.env.OLLAMA_URL || "http://localhost:11434";
        const response = await fetch(
            baseUrl + "/api/tags"
        );

        if (!response.ok) {
            throw new Error("Ollama is unavailable.");
        }

        const data = await response.json();
        const model = process.env.OLLAMA_MODEL || "llama3.2:latest";

        res.json({
            success: true,
            status: "ready",
            model,
            models: data.models || []
        });
    } catch (error) {
        res.status(503).json({
            success: false,
            status: "offline",
            message: "Ollama is not running."
        });
    }
});

router.post("/chat", authMiddleware, async (req, res) => {
    const message = typeof req.body.message === "string"
        ? req.body.message.trim()
        : "";
    const history = Array.isArray(req.body.history)
        ? req.body.history.slice(-12)
        : [];

    if (!message) {
        return res.status(400).json({
            success: false,
            message: "Enter a message for NEXUS AI."
        });
    }

    if (message.length > 4000) {
        return res.status(400).json({
            success: false,
            message: "Message is too long."
        });
    }

    const baseUrl = process.env.OLLAMA_URL || "http://localhost:11434";
    const model = process.env.OLLAMA_MODEL || "llama3.2:latest";

    const messages = [
        {
            role: "system",
            content: "You are NEXUS AI, a helpful assistant inside CM WORLD. Answer clearly, accurately, and in the user's language."
        },
        ...history
            .filter(item =>
                item &&
                ["user", "assistant"].includes(item.role) &&
                typeof item.content === "string"
            )
            .map(item => ({
                role: item.role,
                content: item.content.slice(0, 4000)
            })),
        { role: "user", content: message }
    ];

    try {
        const response = await fetch(baseUrl + "/api/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                model,
                messages,
                stream: false,
                options: {
                    temperature: 0.7,
                    num_predict: 800
                }
            }),
            signal: AbortSignal.timeout(120000)
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || "Ollama request failed.");
        }

        res.json({
            success: true,
            model,
            message: data.message?.content || ""
        });
    } catch (error) {
        res.status(503).json({
            success: false,
            message: "NEXUS AI is unavailable. Make sure Ollama is running."
        });
    }
});

module.exports = router;
