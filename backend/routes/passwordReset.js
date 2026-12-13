
// =====================================
// CM WORLD PASSWORD RESET SYSTEM
// EMAIL + SMS
// =====================================

const express = require("express");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");

const db = require("../database");

const {
    sendEmailCode,
    sendSmsCode
} = require("../services/notificationService");

const router = express.Router();

const CODE_LIFETIME = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;


// =====================================
// DATABASE HELPERS
// =====================================

function dbGet(sql, params) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) reject(err);
            else resolve(row);
        });
    });
}

function dbRun(sql, params) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (err) {
            if (err) reject(err);
            else resolve(this);
        });
    });
}


// =====================================
// HASH RESET CODE
// =====================================

function hashCode(code) {
    const secret = process.env.RESET_CODE_SECRET;

    if (!secret || secret.length < 32) {
        throw new Error("RESET_CODE_SECRET is not configured.");
    }

    return crypto
        .createHmac("sha256", secret)
        .update(code)
        .digest("hex");
}


// =====================================
// REQUEST PASSWORD RESET
// POST /forgot-password/request
// =====================================

router.post("/forgot-password/request", async (req, res) => {

    const response = {
        success: true,
        message: "If an account matches those details, a reset code will be sent."
    };

    try {

        const { method, identifier } = req.body || {};

        if (
            !["email", "sms"].includes(method) ||
            typeof identifier !== "string" ||
            !identifier.trim()
        ) {
            return res.status(400).json({
                success: false,
                message: "Enter your registered email or phone."
            });
        }

        const value = identifier.trim();

        let user;

        if (method === "email") {

            user = await dbGet(
                `SELECT id, email
                 FROM users
                 WHERE lower(email) = lower(?)`,
                [value]
            );

        } else {

            const phone = value.replace(/[\s()-]/g, "");

            if (!/^\+[1-9]\d{7,14}$/.test(phone)) {
                return res.status(400).json({
                    success: false,
                    message: "Enter phone number in international format."
                });
            }

            user = await dbGet(
                "SELECT id, phone FROM users WHERE phone = ?",
                [phone]
            );

        }

        if (!user) {
            return res.json(response);
        }

        const destination =
            method === "email" ? user.email : user.phone;

        const code = String(
            crypto.randomInt(100000, 1000000)
        );

        const codeHash = hashCode(code);

        const expiresAt = Date.now() + CODE_LIFETIME;

        await dbRun(
            `UPDATE password_resets
             SET used = 1
             WHERE user_id = ? AND used = 0`,
            [user.id]
        );

        await dbRun(
            `INSERT INTO password_resets
             (user_id, code_hash, expires_at)
             VALUES (?, ?, ?)`,
            [user.id, codeHash, expiresAt]
        );

        try {

            if (method === "email") {
                await sendEmailCode(destination, code);
            } else {
                await sendSmsCode(destination, code);
            }

        } catch (deliveryError) {

            console.error(
                "Delivery failed:",
                deliveryError.message
            );

            await dbRun(
                `UPDATE password_resets
                 SET used = 1
                 WHERE user_id = ? AND used = 0`,
                [user.id]
            );

            return res.status(503).json({
                success: false,
                message: "Message delivery is unavailable. Try again later."
            });

        }

        return res.json(response);

    } catch (error) {

        console.error("Password reset request:", error.message);

        return res.status(500).json({
            success: false,
            message: "Could not process your request."
        });

    }

});


// =====================================
// VERIFY CODE AND CHANGE PASSWORD
// POST /forgot-password/reset
// =====================================

router.post("/forgot-password/reset", async (req, res) => {

    try {

        const {
            identifier,
            code,
            newPassword
        } = req.body || {};

        if (
            typeof identifier !== "string" ||
            typeof code !== "string" ||
            !/^\d{6}$/.test(code) ||
            typeof newPassword !== "string" ||
            newPassword.length < 8
        ) {
            return res.status(400).json({
                success: false,
                message: "Enter valid details and a password of at least 8 characters."
            });
        }

        const value = identifier.trim();

        const isEmail =
            /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

        const phone = value.replace(/[\s()-]/g, "");

        if (!isEmail && !/^\+[1-9]\d{7,14}$/.test(phone)) {
            return res.status(400).json({
                success: false,
                message: "Enter your registered email or phone."
            });
        }

        const user = await dbGet(
            `SELECT id FROM users
             WHERE lower(email) = lower(?)
             OR phone = ?`,
            [isEmail ? value : "", isEmail ? "" : phone]
        );

        if (!user) {
            return res.status(400).json({
                success: false,
                message: "Invalid or expired reset code."
            });
        }

        const reset = await dbGet(
            `SELECT *
             FROM password_resets
             WHERE user_id = ? AND used = 0
             ORDER BY id DESC
             LIMIT 1`,
            [user.id]
        );

        if (
            !reset ||
            reset.expires_at < Date.now() ||
            reset.attempts >= MAX_ATTEMPTS
        ) {
            if (reset) {
                await dbRun(
                    "UPDATE password_resets SET used = 1 WHERE id = ?",
                    [reset.id]
                );
            }

            return res.status(400).json({
                success: false,
                message: "Invalid or expired reset code."
            });
        }

        const submittedHash = hashCode(code);

        const valid =
            crypto.timingSafeEqual(
                Buffer.from(submittedHash, "hex"),
                Buffer.from(reset.code_hash, "hex")
            );

        if (!valid) {

            await dbRun(
                `UPDATE password_resets
                 SET attempts = attempts + 1
                 WHERE id = ?`,
                [reset.id]
            );

            return res.status(400).json({
                success: false,
                message: "Invalid or expired reset code."
            });

        }

        const passwordHash = await bcrypt.hash(
            newPassword,
            12
        );

        await dbRun(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            [passwordHash, user.id]
        );

        await dbRun(
            `UPDATE password_resets
             SET used = 1
             WHERE user_id = ? AND used = 0`,
            [user.id]
        );

        return res.json({
            success: true,
            message: "Password updated successfully."
        });

    } catch (error) {

        console.error("Password reset error:", error.message);

        return res.status(500).json({
            success: false,
            message: "Could not reset password."
        });

    }

});

module.exports = router;