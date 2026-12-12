document.addEventListener("DOMContentLoaded", () => {
    const requestForm = document.querySelector('form[action="/send_request"]');
    const textarea = document.getElementById("request_text");
    const fileInput = document.getElementById("file");
    const fileName = document.getElementById("assistant-file-name");
    const attachment = document.getElementById("assistant-attachment");
    const accessNote = document.getElementById("assistant-access-note");
    const status = document.getElementById("assistant-status");
    const conversation = document.getElementById("assistant-conversation");
    const emptyState = document.getElementById("assistant-empty-state");
    const submitButton = requestForm ? requestForm.querySelector('button[type="submit"]') : null;

    if (!requestForm || !textarea || !fileInput || !conversation || !submitButton) {
        return;
    }

    const sidebar = document.createElement("aside");
    sidebar.id = "recent-requests-sidebar";
    sidebar.style.cssText = `
        position: fixed;
        top: 60px;
        left: 0;
        width: 260px;
        height: calc(100vh - 60px);
        background: #ffffff;
        border-right: 1px solid #e5e7eb;
        padding: 16px;
        overflow-y: auto;
        z-index: 1010;
    `;
    document.body.appendChild(sidebar);

    let isAuthenticated = false;

    function setStatus(message) {
        if (!status) return;
        status.textContent = message;
        status.hidden = !message;
    }

    function renderSidebar(requests) {
        sidebar.replaceChildren();

        const heading = document.createElement("h3");
        heading.textContent = "Недавние запросы";
        heading.style.cssText = "margin: 0 0 12px; font-size: 16px; color: #111827;";
        sidebar.appendChild(heading);

        if (!isAuthenticated) {
            const message = document.createElement("p");
            message.textContent = "История запросов сохраняется после входа в аккаунт.";
            message.style.cssText = "font-size: 13px; color: #6b7280;";
            sidebar.appendChild(message);
            return;
        }

        if (requests.length === 0) {
            const message = document.createElement("p");
            message.textContent = "Запросов пока нет.";
            message.style.cssText = "font-size: 13px; color: #6b7280;";
            sidebar.appendChild(message);
            return;
        }

        const list = document.createElement("ul");
        list.style.cssText = "list-style: none; padding: 0; margin: 0;";

        requests.forEach((request) => {
            const item = document.createElement("li");
            const text = request["Запрос"] || "(Запрос с файлом)";
            item.style.cssText = `
                margin-bottom: 8px;
                background: #f8fafc;
                border: 1px solid #e2e8f0;
                border-radius: 8px;
                color: #1e293b;
            `;

            const requestButton = document.createElement("button");
            requestButton.type = "button";
            requestButton.textContent = text;
            requestButton.title = text;
            requestButton.setAttribute("aria-label", `Открыть запрос: ${text}`);
            requestButton.style.cssText = `
                display: block;
                width: 100%;
                padding: 10px 12px;
                border: 0;
                border-radius: 8px;
                background: transparent;
                color: inherit;
                font: inherit;
                font-size: 13px;
                text-align: left;
                cursor: pointer;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            `;

            requestButton.addEventListener("click", () => {
                conversation.replaceChildren();
                appendMessage(
                    "assistant-message-user",
                    "Вы",
                    request["Запрос"],
                    request.has_file ? "Файл прикреплён" : null
                );
                appendMessage(
                    "assistant-message-answer",
                    "ИИ-Ассистент",
                    request.response_text || "Ответ для этого запроса отсутствует."
                );
            });
            item.appendChild(requestButton);
            list.appendChild(item);
        });

        sidebar.appendChild(list);
    }

    async function loadRecentRequests() {
        const response = await fetch("/api/recent-requests", { cache: "no-store" });
        if (!response.ok) {
            throw new Error(`Не удалось загрузить историю запросов: ${response.status}`);
        }
        renderSidebar(await response.json());
    }

    function appendMessage(className, label, text, fileLabel) {
        if (emptyState && emptyState.isConnected) {
            emptyState.remove();
        }

        const message = document.createElement("p");
        message.className = `assistant-message ${className}`;
        const title = document.createElement("strong");
        title.textContent = `${label}:`;
        message.appendChild(title);
        message.appendChild(document.createTextNode(text ? ` ${text}` : ""));

        if (fileLabel) {
            const fileInfo = document.createElement("small");
            fileInfo.className = "text-body-secondary";
            fileInfo.textContent = ` Прикреплённый файл: ${fileLabel}`;
            message.appendChild(fileInfo);
        }

        conversation.appendChild(message);
        message.scrollIntoView({ behavior: "smooth", block: "end" });
    }

    requestForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (submitButton.disabled) return;

        const text = textarea.value.trim();
        const file = fileInput.files.length > 0 ? fileInput.files[0] : null;
        if (!text && !file) {
            setStatus("Введите запрос или прикрепите файл.");
            textarea.focus();
            return;
        }

        setStatus("");
        submitButton.disabled = true;

        const headers = { Accept: "application/json" };
        let body;
        if (isAuthenticated) {
            body = new FormData(requestForm);
        } else {
            headers["Content-Type"] = "application/json";
            body = JSON.stringify({ request_text: text });
        }

        try {
            const response = await fetch("/send_request", {
                method: "POST",
                headers,
                body
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.error || `Ошибка отправки запроса: ${response.status}`);
            }

            appendMessage(
                "assistant-message-user",
                "Вы",
                result.request,
                result.fileName
            );
            appendMessage("assistant-message-answer", "ИИ-Ассистент", result.answer);

            textarea.value = "";
            fileInput.value = "";
            if (fileName) fileName.textContent = "Файл не выбран";

            if (isAuthenticated) {
                await loadRecentRequests();
            }
        } catch (error) {
            setStatus(error.message);
        } finally {
            submitButton.disabled = false;
        }
    });

    fetch("/api/session", { cache: "no-store" })
        .then((response) => {
            if (!response.ok) {
                throw new Error(`Не удалось проверить сессию: ${response.status}`);
            }
            return response.json();
        })
        .then(async (session) => {
            isAuthenticated = typeof session.username === "string" && session.username.length > 0;
            fileInput.disabled = !isAuthenticated;
            attachment.hidden = !isAuthenticated;
            if (accessNote) accessNote.hidden = isAuthenticated;

            if (isAuthenticated) {
                await loadRecentRequests();
            } else {
                renderSidebar([]);
            }
        })
        .catch((error) => {
            isAuthenticated = false;
            fileInput.disabled = true;
            attachment.hidden = true;
            if (accessNote) accessNote.hidden = false;
            renderSidebar([]);
            setStatus(error.message);
        });
});
