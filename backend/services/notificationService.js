
// =====================================
// CM WORLD NOTIFICATION SERVICE
// EMAIL + SMS
// =====================================

const nodemailer = require("nodemailer");
const twilio = require("twilio");

// =====================================
// SEND EMAIL CODE
// =====================================

async function sendEmailCode(destination, code) {

    const transporter = nodemailer.createTransport({

        host: process.env.SMTP_HOST,

        port: Number(process.env.SMTP_PORT || 587),

        secure: process.env.SMTP_SECURE === "true",

        auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS
        }

    });

    await transporter.sendMail({

        from: process.env.SMTP_FROM,

        to: destination,

        subject: "CM World Password Reset",

        text: `Your CM World verification code is ${code}. It expires in 10 minutes.`,

        html: `
            <h2>CM World</h2>

            <p>Your password reset code is:</p>

            <h1>${code}</h1>

            <p>This code expires in 10 minutes.</p>

            <p>If you did not request this, ignore this email.</p>
        `

    });

}


// =====================================
// SEND SMS CODE
// =====================================

async function sendSmsCode(destination, code) {

    const client = twilio(

        process.env.TWILIO_ACCOUNT_SID,

        process.env.TWILIO_AUTH_TOKEN

    );

    await client.messages.create({

        body: `Your CM World password reset code is ${code}. It expires in 10 minutes.`,

        from: process.env.TWILIO_FROM_NUMBER,

        to: destination

    });

}


// =====================================
// EXPORT FUNCTIONS
// =====================================

module.exports = {

    sendEmailCode,

    sendSmsCode

};