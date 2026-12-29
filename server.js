"use strict";

const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");

const ROOT = __dirname;
const ORDER_DIR = process.env.ORDER_DIR || path.join(ROOT, "private-orders");
const DELIVERY = {
    "nova-post": "Нова пошта — відділення",
    "nova-locker": "Нова пошта — поштомат",
    courier: "Кур'єрська доставка"
};

const MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp"
};

// Єдині публічні файли. .env та private-orders недоступні через браузер.
function publicFile(urlPath) {
    if (urlPath === "/") return "index.html";
    if (["/index.html", "/product.html", "/style.css", "/product-page.css", "/product-variants.css", "/product-variants.js", "/app.js", "/products.json"].includes(urlPath)) {
        return urlPath.slice(1);
    }
    if (/^\/images\/[\w-]+\.(png|jpe?g|webp)$/i.test(urlPath)) return urlPath.slice(1);
    return null;
}

function reply(res, status, data) {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(data));
}

async function readJSON(req) {
    let length = 0;
    const chunks = [];
    for await (const chunk of req) {
        length += chunk.length;
        if (length > 16000) throw Object.assign(new Error("Запит завеликий."), { status: 413 });
        chunks.push(chunk);
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
        throw Object.assign(new Error("Некоректний формат запиту."), { status: 400 });
    }
}

function requiredString(value, max, field) {
    if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
        throw Object.assign(new Error("Перевірте поле: " + field), { status: 400 });
    }
    return value.trim();
}

function validate(input, catalog) {
    const bad = message => { throw Object.assign(new Error(message), { status: 400 }); };
    if (!input || typeof input !== "object") bad("Некоректне замовлення.");
    if (typeof input.requestId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.requestId)) {
        bad("Некоректний номер запиту.");
    }
    if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 100) {
        bad("Оберіть хоча б один товар.");
    }
    const seen = new Set();
    const items = input.items.map(item => {
        const product = catalog.find(p => p.id === item?.id);
        if (!product || seen.has(item.id) || !Number.isInteger(item.quantity) ||
            item.quantity < 1 || item.quantity > 99) bad("Перевірте товари та кількість.");
        seen.add(item.id);
        // Ціна й назва беруться з серверного products.json, не з браузера.
        const cents = Math.round(Number(product.price) * 100);
        if (!Number.isSafeInteger(cents) || cents < 0) throw new Error("Некоректна ціна в каталозі.");
        return { id: product.id, name: product.name, quantity: item.quantity, unitCents: cents };
    });
    const phone = requiredString(input.phone, 25, "телефон");
    const digits = phone.replace(/\D/g, "");
    if (!/^[+\d\s().-]+$/.test(phone) || digits.length < 9 || digits.length > 15) {
        bad("Вкажіть дійсний номер телефону.");
    }
    if (!Object.hasOwn(DELIVERY, input.delivery)) bad("Оберіть спосіб доставки.");
    if (input.consent !== true) bad("Підтвердьте згоду на обробку даних.");
    return {
        requestId: input.requestId.toLowerCase(),
        name: requiredString(input.name, 100, "ім'я"),
        phone,
        city: requiredString(input.city, 100, "місто"),
        delivery: DELIVERY[input.delivery],
        address: requiredString(input.address, 200, "відділення або адреса"),
        comment: typeof input.comment === "string" ? input.comment.trim().slice(0, 500) : "",
        items,
        totalCents: items.reduce((sum, item) => sum + item.unitCents * item.quantity, 0)
    };
}

const money = cents => (cents / 100).toFixed(2) + " грн";

function makeEmail(order) {
    return [
        "Нове замовлення RoNi № " + order.orderId,
        "Дата: " + order.createdAt,
        "",
        "Ім’я: " + order.name,
        "Телефон: " + order.phone,
        "Місто: " + order.city,
        "Доставка: " + order.delivery,
        "Відділення / адреса: " + order.address,
        "Коментар: " + (order.comment || "—"),
        "",
        "Товари:",
        ...order.items.map((item, i) =>
            (i + 1) + ". " + item.name + " — " + item.quantity + " шт. × " +
            money(item.unitCents) + " = " + money(item.unitCents * item.quantity)),
        "",
        "Сума товарів: " + money(order.totalCents),
        "",
        "Зателефонуйте клієнту для підтвердження та погодження оплати й доставки."
    ].join("\n");
}

// Перед запуском заповніть .env. Паролі НІКОЛИ не додавайте в app.js.
function configureEmail() {
    if (process.env.BREVO_API_KEY) {
        const { BREVO_API_KEY, MAIL_FROM, ORDER_EMAIL } = process.env;

        if (!MAIL_FROM || !ORDER_EMAIL) {
            console.warn("Brevo: missing email settings.");
            return null;
        }

        return async order => {
            const response = await fetch(
                "https://api.brevo.com/v3/smtp/email",
                {
                    method: "POST",
                    headers: {
                        "api-key": BREVO_API_KEY,
                        "content-type": "application/json",
                        accept: "application/json"
                    },
                    body: JSON.stringify({
                        sender: {
                            name: "RoNi",
                            email: MAIL_FROM
                        },
                        to: [{ email: ORDER_EMAIL }],
                        subject: "RoNi: нове замовлення № " + order.orderId,
                        textContent: makeEmail(order)
                    }),
                    signal: AbortSignal.timeout(20000)
                }
            );

            if (!response.ok) {
                throw new Error("Brevo HTTP " + response.status);
            }

            const result = await response.json();
            if (!result.messageId) {
                throw new Error("Brevo did not return a message ID.");
            }
        };
    }
    const { SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, ORDER_EMAIL, MAIL_FROM } = process.env;
    if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !ORDER_EMAIL) {
        console.warn("SMTP ще не налаштовано. Форма працюватиме після заповнення .env.");
        return null;
    }
    const nodemailer = require("nodemailer");
    const transporter = nodemailer.createTransport({
        host: SMTP_HOST,
        port: Number(SMTP_PORT || 587),
        secure: SMTP_SECURE === "true",
        requireTLS: SMTP_SECURE !== "true",
        auth: { user: SMTP_USER, pass: SMTP_PASS },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 20000
    });
    return async order => {
        const result = await transporter.sendMail({
            from: MAIL_FROM || SMTP_USER,
            to: ORDER_EMAIL,
            subject: "RoNi: нове замовлення № " + order.orderId,
            text: makeEmail(order)
        });
        if (!result.accepted?.length) throw new Error("SMTP не прийняв лист.");
    };
}

// Запис спочатку у приватний файл, потім надсилання листа.
// Повтор з тим самим ID після успіху не надсилає лист ще раз.
function createServer({ sendMail = null, orderDir = ORDER_DIR } = {}) {
    const pending = new Set();
    const limits = new Map();

    function rateAllowed(address) {
        const now = Date.now();
        for (const [key, entry] of limits) {
            if (entry.until <= now) limits.delete(key);
        }
        const entry = limits.get(address) || { count: 0, until: now + 60000 };
        if (entry.count >= 10) return false;
        entry.count++;
        limits.set(address, entry);
        return true;
    }

    return http.createServer(async (req, res) => {
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
        res.setHeader("X-Frame-Options", "DENY");
        try {
            const urlPath = new URL(req.url, "http://localhost").pathname;
            if (urlPath === "/api/orders" && req.method === "POST") {
                if (!sendMail) {
                    return reply(res, 503, { success: false, message: "Надсилання замовлень тимчасово недоступне. Спробуйте пізніше." });
                }
                if (!rateAllowed(req.socket.remoteAddress)) {
                    return reply(res, 429, { success: false, message: "Забагато спроб. Зачекайте хвилину." });
                }
                if (!req.headers["content-type"]?.startsWith("application/json")) {
                    return reply(res, 415, { success: false, message: "Некоректний формат запиту." });
                }
                const raw = await readJSON(req);
                const catalog = JSON.parse(await fs.readFile(path.join(ROOT, "products.json"), "utf8"));
                const data = validate(raw, catalog);
                const fingerprint = createHash("sha256").update(JSON.stringify(data)).digest("hex");
                const id = data.requestId;
                if (pending.has(id)) {
                    return reply(res, 409, { success: false, message: "Замовлення вже обробляється. Зачекайте." });
                }
                pending.add(id);
                try {
                    await fs.mkdir(orderDir, { recursive: true, mode: 0o700 });
                    const file = path.join(orderDir, id + ".json");
                    let record;
                    try {
                        record = JSON.parse(await fs.readFile(file, "utf8"));
                    } catch (error) {
                        if (error.code !== "ENOENT") throw error;
                        record = {
                            ...data, fingerprint, orderId: id.slice(0, 12).toUpperCase(),
                            createdAt: new Date().toISOString(), status: "pending"
                        };
                        await fs.writeFile(file, JSON.stringify(record, null, 2), { flag: "wx", mode: 0o600 });
                    }
                    if (record.fingerprint !== fingerprint) {
                        return reply(res, 409, { success: false, message: "Дані замовлення змінилися. Відкрийте форму повторно." });
                    }
                    if (record.status !== "sent") {
                        try {
                            await sendMail(record);
                        } catch (error) {
                            console.error("Не вдалося надіслати лист:", error.code || error.message);
                            return reply(res, 503, {
                                success: false,
                                message: "Не вдалося надіслати лист менеджеру. Спробуйте ще раз — кошик збережено."
                            });
                        }
                        record.status = "sent";
                        record.sentAt = new Date().toISOString();
                        const temp = file + ".tmp";
                        await fs.writeFile(temp, JSON.stringify(record, null, 2), { mode: 0o600 });
                        await fs.rename(temp, file);
                    }
                    return reply(res, 200, { success: true, orderId: record.orderId });
                } finally {
                    pending.delete(id);
                }
            }
            if (!["GET", "HEAD"].includes(req.method)) {
                return reply(res, 405, { message: "Method not allowed" });
            }
            const relative = publicFile(urlPath);
            if (!relative) return reply(res, 404, { message: "Не знайдено." });
            const file = path.join(ROOT, relative);
            let body;
            try { body = await fs.readFile(file); }
            catch (error) {
                if (error.code === "ENOENT") return reply(res, 404, { message: "Не знайдено." });
                throw error;
            }
            res.writeHead(200, {
                "Content-Type": MIME[path.extname(file)] || "application/octet-stream",
                "Content-Length": body.length,
                "Cache-Control": "no-cache"
            });
            res.end(req.method === "HEAD" ? undefined : body);
        } catch (error) {
            const status = error.status || 500;
            if (status === 500) console.error("RoNi server:", error.code || error.message);
            if (!res.headersSent && !res.destroyed) {
                reply(res, status, {
                    success: false,
                    message: status === 500 ? "Помилка сервера. Спробуйте пізніше." : error.message
                });
            }
        }
    });
}

if (require.main === module) {
    const port = Number(process.env.PORT || 3001);
    const server = createServer({ sendMail: configureEmail() });
    server.listen(port, "0.0.0.0", () => {
        console.log("RoNi: http://localhost:" + port);
    });
}

module.exports = { createServer, makeEmail };
