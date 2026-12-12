const express = require("express");
const sqlite3 = require("sqlite3").verbose();
const multer = require("multer");
const session = require("express-session");
const nodemailer = require("nodemailer");
const path = require("path");
const { randomBytes, scrypt: scryptCallback, timingSafeEqual } = require("crypto");
const { promisify } = require("util");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const scrypt = promisify(scryptCallback);
const PASSWORD_KEY_LENGTH = 64;
const MAX_UPLOAD_BYTES = 14 * 1024 * 1024;
const GEMINI_MODEL = process.env.GEMINI_MODEL && process.env.GEMINI_MODEL.trim()
    ? process.env.GEMINI_MODEL.trim()
    : "gemini-3.1-flash-lite";
const OLLAMA_MODEL = process.env.OLLAMA_MODEL && process.env.OLLAMA_MODEL.trim()
    ? process.env.OLLAMA_MODEL.trim()
    : "qwen3-vl:2b";
const SUPPORTED_IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
let registrationMailer = null;
let geminiClient = null;

// Подключение к базе данных AI-Database.db и включение внешних ключей
const databasePath = process.env.DATABASE_PATH
    ? path.resolve(process.env.DATABASE_PATH)
    : path.join(__dirname, "Ai-Database.db");
const db = new sqlite3.Database(databasePath, (err) => {
    if (err) {
        console.error("Ошибка подключения к БД:", err.message);
        process.exitCode = 1;
        return;
    }

    db.run("PRAGMA foreign_keys = ON", (pragmaErr) => {
        if (pragmaErr) {
            console.error("Ошибка настройки БД:", pragmaErr.message);
            process.exitCode = 1;
            return;
        }
        ensurePasswordColumn();
    });
});

function ensurePasswordColumn() {
    db.all(`PRAGMA table_info("Пользователи")`, (err, columns) => {
        if (err) {
            console.error("Ошибка проверки схемы БД:", err.message);
            process.exitCode = 1;
            return;
        }

        if (columns.some((column) => column.name === "Пароль")) {
            console.log(`Подключено к БД: ${databasePath}`);
            startServer();
            return;
        }

        db.run(`ALTER TABLE "Пользователи" ADD COLUMN "Пароль" TEXT`, (migrationErr) => {
            if (migrationErr) {
                console.error("Ошибка добавления поля пароля:", migrationErr.message);
                process.exitCode = 1;
                return;
            }
            console.log("Добавлено поле пароля в таблицу Пользователи");
            console.log(`Подключено к БД: ${databasePath}`);
            startServer();
        });
    });
}

function startServer() {
    app.listen(PORT, () => {
        console.log(`Сервер запущен на http://localhost:${PORT}`);
    });
}

async function hashPassword(password) {
    const salt = randomBytes(16);
    const hash = await scrypt(password, salt, PASSWORD_KEY_LENGTH);
    return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

async function verifyPassword(password, storedHash) {
    if (typeof storedHash !== "string") {
        return false;
    }

    const [algorithm, saltHex, hashHex] = storedHash.split("$");
    if (
        algorithm !== "scrypt"
        || !/^[a-f0-9]{32}$/i.test(saltHex || "")
        || !/^[a-f0-9]{128}$/i.test(hashHex || "")
    ) {
        return false;
    }

    const salt = Buffer.from(saltHex, "hex");
    const expectedHash = Buffer.from(hashHex, "hex");
    const actualHash = await scrypt(password, salt, expectedHash.length);
    return timingSafeEqual(expectedHash, actualHash);
}

function setAuthenticatedSession(req, res, username) {
    req.session.regenerate((err) => {
        if (err) {
            return res.status(500).send(`Ошибка создания сессии: ${err.message}`);
        }
        req.session.username = username;
        res.redirect("/assistant.html");
    });
}

function isValidPassword(password) {
    return typeof password === "string"
        && password.length >= 8
        && password.length <= 128;
}

function isNonEmptyString(value) {
    return typeof value === "string" && value.trim().length > 0;
}

function getRegistrationMailer() {
    const { SMTP_HOST, SMTP_USER, SMTP_PASS } = process.env;
    if (![SMTP_HOST, SMTP_USER, SMTP_PASS].every(isNonEmptyString)) {
        throw new Error("Настройте SMTP_HOST, SMTP_USER и SMTP_PASS для отправки почты.");
    }

    if (registrationMailer) {
        return registrationMailer;
    }

    const port = Number(process.env.SMTP_PORT || 587);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("SMTP_PORT должен быть числом от 1 до 65535.");
    }

    registrationMailer = nodemailer.createTransport({
        host: SMTP_HOST,
        port,
        secure: process.env.SMTP_SECURE === "true" || port === 465,
        auth: {
            user: SMTP_USER,
            pass: SMTP_PASS
        }
    });
    return registrationMailer;
}

async function sendRegistrationEmail(email, firstName) {
    const mailer = getRegistrationMailer();
    await mailer.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: email,
        subject: "Регистрация прошла успешно — ИИ-Ассистент",
        text: `Здравствуйте, ${firstName}!\n\nВаша регистрация в ИИ-Ассистенте успешно завершена.`
    });
}

// Настройка Multer для хранения загружаемых файлов в буфере (для записи в BLOB)
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_BYTES }
});

function parseAuthorizedUpload(req, res, next) {
    if (!req.is("multipart/form-data")) {
        return next();
    }

    if (!req.session.username) {
        return res.status(401).json({ error: "Для прикрепления файлов войдите или зарегистрируйтесь." });
    }

    upload.single("file")(req, res, (err) => {
        if (err) {
            if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
                return res.status(413).json({ error: "Размер файла не должен превышать 14 МБ." });
            }
            return res.status(400).json({ error: `Ошибка загрузки файла: ${err.message}` });
        }
        next();
    });
}

// Middleware для обработки данных форм, JSON и сессий
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(session({
    secret: "ai-assistant-local-secret-key",
    resave: false,
    saveUninitialized: false
}));

const publicFiles = new Map([
    ["/assistant.html", "assistant.html"],
    ["/login.html", "login.html"],
    ["/register.html", "register.html"],
    ["/style.css", "style.css"],
    ["/navbar.js", "navbar.js"],
    ["/sidebar.js", "sidebar.js"],
    ["/prompts.js", "prompts.js"]
]);

app.get("/logout.html", (req, res, next) => {
    req.session.destroy((err) => {
        if (err) {
            return res.status(500).send(`Ошибка завершения сессии: ${err.message}`);
        }
        res.clearCookie("connect.sid");
        res.sendFile(path.join(__dirname, "logout.html"), (sendErr) => {
            if (sendErr) {
                next(sendErr);
            }
        });
    });
});

app.get([...publicFiles.keys()], (req, res, next) => {
    const fileName = publicFiles.get(req.path);
    res.sendFile(path.join(__dirname, fileName), (err) => {
        if (err) {
            next(err);
        }
    });
});

app.get("/profile.html", (req, res, next) => {
    if (!req.session.username) {
        return res.redirect("/login.html");
    }
    res.sendFile(path.join(__dirname, "profile.html"), (err) => {
        if (err) {
            next(err);
        }
    });
});

app.get("/", (req, res) => {
    res.redirect("/assistant.html");
});

app.get("/api/session", (req, res) => {
    res.set("Cache-Control", "no-store");
    const username = req.session.username;
    if (!username) {
        return res.json({ username: null });
    }

    db.get(
        `SELECT "Имя пользователя" AS username FROM Пользователи WHERE "Имя пользователя" = ?`,
        [username],
        (err, user) => {
            if (err) {
                return res.status(500).json({ error: `Ошибка проверки сессии: ${err.message}` });
            }
            if (user) {
                return res.json({ username: user.username });
            }

            req.session.destroy((destroyErr) => {
                if (destroyErr) {
                    return res.status(500).json({ error: `Ошибка завершения сессии: ${destroyErr.message}` });
                }
                res.clearCookie("connect.sid");
                res.json({ username: null });
            });
        }
    );
});

// 1. РЕГИСТРАЦИЯ (таблица "Пользователи")
app.post("/register", (req, res) => {
    const { first_name, last_name, username, email, password, password_confirm } = req.body;
    if (![first_name, last_name, username, email].every(isNonEmptyString)) {
        return res.status(400).send("Заполните все поля регистрации.");
    }
    if (!isValidPassword(password)) {
        return res.status(400).send("Пароль должен содержать от 8 до 128 символов.");
    }
    if (password !== password_confirm) {
        return res.status(400).send("Пароли не совпадают.");
    }
    hashPassword(password).then((passwordHash) => {
        const sql = `
            INSERT INTO Пользователи (Имя, Фамилия, "Имя пользователя", Почта, Пароль)
            VALUES (?, ?, ?, ?, ?)
        `;

        db.run(sql, [first_name, last_name, username, email, passwordHash], function (err) {
            if (err) {
                return res.status(400).send(`Ошибка регистрации (возможно, логин или почта уже заняты): ${err.message}`);
            }
            sendRegistrationEmail(email, first_name).catch((mailErr) => {
                console.warn("Не удалось отправить письмо о регистрации:", mailErr.message);
            });
            setAuthenticatedSession(req, res, username);
        });
    }).catch((err) => {
        console.error("Ошибка хеширования пароля:", err.message);
        res.status(500).send("Не удалось сохранить пароль.");
    });
});

// 2. АВТОРИЗАЦИЯ (проверка имени пользователя, почты и пароля)
app.post("/login", (req, res) => {
    const { username, email, password } = req.body;
    if (![username, email].every(isNonEmptyString)) {
        return res.status(400).send("Введите имя пользователя и почту.");
    }
    if (!isValidPassword(password)) {
        return res.status(400).send("Введите пароль длиной от 8 до 128 символов.");
    }

    const sql = `
        SELECT id, "Имя пользователя", Пароль
        FROM Пользователи
        WHERE "Имя пользователя" = ? AND Почта = ?
    `;

    db.get(sql, [username, email], (err, user) => {
        if (err) {
            return res.status(500).send(`Ошибка сервера: ${err.message}`);
        }
        if (!user) {
            return res.status(401).send('Пользователь не найден. <a href="/login.html">Попробовать снова</a>');
        }

        if (!user["Пароль"]) {
            return res.status(401).send('Неверные данные для входа. <a href="/login.html">Попробовать снова</a>');
        }

        verifyPassword(password, user["Пароль"]).then((isValid) => {
            if (!isValid) {
                return res.status(401).send('Неверные данные для входа. <a href="/login.html">Попробовать снова</a>');
            }
            setAuthenticatedSession(req, res, user["Имя пользователя"]);
        }).catch((verifyErr) => {
            console.error("Ошибка проверки пароля:", verifyErr.message);
            res.status(500).send("Не удалось проверить пароль.");
        });
    });
});

// 3. ВЫХОД ИЗ СИСТЕМЫ
app.post("/logout", (req, res) => {
    res.redirect("/logout.html");
});

app.get("/logout", (req, res) => {
    res.redirect("/logout.html");
});

let aiSession = null;

async function getGeminiClient() {
    if (!geminiClient) {
        const { GoogleGenAI } = await import("@google/genai");
        geminiClient = new GoogleGenAI({
            apiKey: process.env.GEMINI_API_KEY.trim()
        });
    }
    return geminiClient;
}

async function getLocalAiSession() {
    if (aiSession) return aiSession;

    // Динамический импорт для совместимости с require() в server.js
    const { getLlama, LlamaChatSession } = await import("node-llama-cpp");
    const llama = await getLlama();
    const model = await llama.loadModel({
        modelPath: process.env.AI_MODEL_PATH
            ? path.resolve(process.env.AI_MODEL_PATH)
            : path.join(__dirname, "models", "qwen2.5-3b-instruct-q4_k_m.gguf")
    });
    const context = await model.createContext();
    aiSession = new LlamaChatSession({
        contextSequence: context.getSequence()
    });
    return aiSession;
}

async function generateOllamaAnswer(prompt, file) {
    const baseUrl = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
    const tagsResponse = await fetch(`${baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(5000)
    });
    if (!tagsResponse.ok) {
        throw new Error(`Ollama returned HTTP ${tagsResponse.status} while checking model availability.`);
    }

    const tags = await tagsResponse.json();
    if (!Array.isArray(tags.models) || !tags.models.some((model) => model.name === OLLAMA_MODEL)) {
        return "Локальная vision-модель загружается на сервер. Повторите запрос через несколько минут.";
    }

    const response = await fetch(`${baseUrl}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            model: OLLAMA_MODEL,
            prompt,
            images: file ? [file.buffer.toString("base64")] : undefined,
            stream: false,
            options: { num_ctx: 4096 }
        }),
        signal: AbortSignal.timeout(180000)
    });
    if (!response.ok) {
        throw new Error(`Ollama returned HTTP ${response.status} while generating a response.`);
    }

    const result = await response.json();
    if (!isNonEmptyString(result.response)) {
        throw new Error("Ollama returned an empty response.");
    }
    return result.response.trim();
}

async function generateAssistantAnswer(requestText, file) {
    const prompt = requestText || (file ? "Опиши содержимое прикреплённого изображения." : "Пустой запрос");
    const apiKey = process.env.GEMINI_API_KEY;
    const provider = process.env.AI_PROVIDER
        ? process.env.AI_PROVIDER.trim().toLowerCase()
        : (isNonEmptyString(apiKey) ? "gemini" : "local");

    if (provider === "gemini") {
        if (!isNonEmptyString(apiKey)) {
            return "Для облачного ИИ добавьте GEMINI_API_KEY в переменные окружения хостинга.";
        }
        if (file && !SUPPORTED_IMAGE_MIME_TYPES.has(file.mimetype.toLowerCase())) {
            return "Для облачной обработки прикрепите изображение в формате JPEG, PNG или WebP.";
        }

        try {
            const client = await getGeminiClient();
            const input = [{ type: "text", text: prompt }];
            if (file) {
                input.push({
                    type: "image",
                    data: file.buffer.toString("base64"),
                    mime_type: file.mimetype.toLowerCase()
                });
            }

            const interaction = await client.interactions.create({
                model: GEMINI_MODEL,
                input
            });
            if (!isNonEmptyString(interaction.output_text)) {
                throw new Error("Gemini вернул пустой ответ.");
            }
            return interaction.output_text.trim();
        } catch (err) {
            console.error("Ошибка Gemini API:", err.message);
            return "Облачный ИИ временно недоступен. Проверьте настройки GEMINI_API_KEY в переменных окружения хостинга.";
        }
    }

    if (provider === "ollama") {
        if (file && !SUPPORTED_IMAGE_MIME_TYPES.has(file.mimetype.toLowerCase())) {
            return "Для обработки прикрепите изображение в формате JPEG, PNG или WebP.";
        }

        try {
            return await generateOllamaAnswer(prompt, file);
        } catch (err) {
            console.error("Ошибка локальной vision-модели:", err.message);
            return "Локальный ИИ временно недоступен. Проверьте, что Ollama запущена и модель загружена.";
        }
    }

    if (provider !== "local") {
        return "Неизвестный AI_PROVIDER. Укажите gemini, ollama или local.";
    }

    if (file) {
        return "Для анализа изображений настройте GEMINI_API_KEY. Локальная модель не поддерживает изображения.";
    }

    try {
        const session = await getLocalAiSession();
        return await session.prompt(prompt);
    } catch (err) {
        console.error("Ошибка встроенной нейросети:", err.message);
        return "ИИ не настроен. На хостинге добавьте GEMINI_API_KEY; для локальной модели задайте AI_MODEL_PATH.";
    }
}

app.post("/send_request", parseAuthorizedUpload, async (req, res) => {
    const username = req.session.username || null;
    const requestText = req.body && typeof req.body.request_text === "string"
        ? req.body.request_text.trim()
        : "";
    const file = req.file || null;

    if (!requestText && !file) {
        return res.status(400).json({ error: "Введите запрос или прикрепите файл." });
    }

    const respond = (payload) => {
        if (req.headers.accept && req.headers.accept.includes("application/json")) {
            return res.json(payload);
        }
        res.redirect("/assistant.html");
    };

    const generateAndRespond = async () => {
        const answer = await generateAssistantAnswer(requestText, file);
        const payload = {
            request: requestText,
            answer,
            fileName: file ? file.originalname : null
        };

        if (!username) {
            return res.json(payload);
        }

        db.run(
            `INSERT INTO Ответы (Кому, Ответ, Файл) VALUES (?, ?, ?)`,
            [username, answer, null],
            (err) => {
                if (err) {
                    return res.status(500).json({ error: `Ошибка сохранения ответа: ${err.message}` });
                }
                respond(payload);
            }
        );
    };

    if (!username) {
        return generateAndRespond();
    }

    db.run(
        `INSERT INTO Запросы ("От кого", Запрос, Файл) VALUES (?, ?, ?)`,
        [username, requestText, file ? file.buffer : null],
        (err) => {
            if (err) {
                return res.status(500).json({ error: `Ошибка сохранения запроса: ${err.message}` });
            }
            generateAndRespond();
        }
    );
});

// 5. API ДЛЯ БОКОВОЙ ПАНЕЛИ (недавние запросы текущего пользователя)
app.get("/api/recent-requests", (req, res) => {
    const username = req.session.username;
    if (!username) {
        return res.status(401).json([]);
    }

    const sql = `
        SELECT
            q.id,
            q."Запрос",
            CASE WHEN q.Файл IS NOT NULL THEN 1 ELSE 0 END AS has_file,
            a.Ответ AS response_text
        FROM Запросы q
        LEFT JOIN Ответы a ON q.id = a.id
        WHERE q."От кого" = ?
        ORDER BY q.id DESC
        LIMIT 20
    `;

    db.all(sql, [username], (err, rows) => {
        if (err) {
            return res.status(500).json({ error: err.message });
        }
        res.json(rows);
    });
});

// 6. API ДЛЯ ЛИЧНОГО КАБИНЕТА (данные профиля и история запросов/ответов)
app.get("/api/profile", (req, res) => {
    res.set("Cache-Control", "no-store");
    const username = req.session.username;
    if (!username) {
        return res.status(401).json({ error: "Не авторизован" });
    }

    db.get(
        `SELECT id, Имя, Фамилия, "Имя пользователя", Почта FROM Пользователи WHERE "Имя пользователя" = ?`,
        [username],
        (err, user) => {
        if (err) {
            return res.status(500).json({ error: `Ошибка загрузки профиля: ${err.message}` });
        }
        if (!user) {
            return res.status(404).json({ error: "Пользователь не найден" });
        }

        const historySql = `
            SELECT 
                q.id,
                q.Запрос AS request_text,
                CASE WHEN q.Файл IS NOT NULL THEN 1 ELSE 0 END AS has_req_file,
                a.Ответ AS response_text,
                CASE WHEN a.Файл IS NOT NULL THEN 1 ELSE 0 END AS has_resp_file
            FROM Запросы q
            LEFT JOIN Ответы a ON q.id = a.id
            WHERE q."От кого" = ?
            ORDER BY q.id DESC
        `;

        db.all(historySql, [username], (histErr, history) => {
            if (histErr) {
                return res.status(500).json({ error: `Ошибка загрузки истории: ${histErr.message}` });
            }
            res.json({ user, history });
        });
    });
});

// 7. ОБНОВЛЕНИЕ ДАННЫХ ПРОФИЛЯ (сработает ON UPDATE CASCADE в SQLite)
app.post("/update_profile", (req, res) => {
    const currentUsername = req.session.username;
    if (!currentUsername) {
        return res.redirect("/login.html");
    }

    const { first_name, last_name, username, email } = req.body;
    const sql = `
        UPDATE Пользователи
        SET Имя = ?, Фамилия = ?, "Имя пользователя" = ?, Почта = ?
        WHERE "Имя пользователя" = ?
    `;

    db.run(sql, [first_name, last_name, username, email, currentUsername], function (err) {
        if (err) {
            return res.status(400).send(`Ошибка обновления профиля: ${err.message}`);
        }
        req.session.username = username;
        res.redirect("/profile.html");
    });
});

app.post("/change_password", (req, res) => {
    const username = req.session.username;
    if (!username) {
        return res.redirect("/login.html");
    }

    const { current_password, new_password, new_password_confirm } = req.body;
    if (!isValidPassword(current_password)) {
        return res.status(400).send("Введите текущий пароль длиной от 8 до 128 символов.");
    }
    if (!isValidPassword(new_password)) {
        return res.status(400).send("Новый пароль должен содержать от 8 до 128 символов.");
    }
    if (new_password !== new_password_confirm) {
        return res.status(400).send("Новые пароли не совпадают.");
    }

    db.get(
        `SELECT id, Пароль AS password_hash FROM Пользователи WHERE "Имя пользователя" = ?`,
        [username],
        (err, user) => {
            if (err) {
                return res.status(500).send(`Ошибка поиска пользователя: ${err.message}`);
            }
            if (!user) {
                return res.status(404).send("Пользователь не найден.");
            }

            verifyPassword(current_password, user.password_hash).then((isValid) => {
                if (!isValid) {
                    return res.status(401).send("Текущий пароль указан неверно.");
                }

                return hashPassword(new_password).then((passwordHash) => {
                    db.run(
                        `UPDATE Пользователи SET Пароль = ? WHERE id = ?`,
                        [passwordHash, user.id],
                        function (updateErr) {
                            if (updateErr) {
                                return res.status(500).send(`Ошибка изменения пароля: ${updateErr.message}`);
                            }
                            if (this.changes !== 1) {
                                return res.status(404).send("Пользователь не найден.");
                            }
                            res.redirect("/profile.html?password=changed");
                        }
                    );
                });
            }).catch((passwordErr) => {
                console.error("Ошибка смены пароля:", passwordErr.message);
                res.status(500).send("Не удалось изменить пароль.");
            });
        }
    );
});

// 8. УДАЛЕНИЕ АККАУНТА (сработает ON DELETE CASCADE в SQLite)
app.post("/delete_account", (req, res) => {
    const username = req.session.username;
    if (!username) {
        return res.redirect("/login.html");
    }

    db.run(`DELETE FROM Пользователи WHERE "Имя пользователя" = ?`, [username], function (err) {
        if (err) {
            return res.status(500).send(`Ошибка удаления аккаунта: ${err.message}`);
        }
        req.session.destroy(() => {
            res.redirect("/register.html");
        });
    });
});
