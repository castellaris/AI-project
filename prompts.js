document.addEventListener("DOMContentLoaded", () => {
    // Набор готовых подсказок для быстрого старта диалога с ИИ
    const promptSuggestions = [
        {
            title: "Написать код",
            description: "Создай SQL-запрос для выборки данных из таблицы",
            prompt: "Напиши SQL-запрос для выборки всех записей из таблицы Запросы для конкретного пользователя."
        },
        {
            title: "Анализ текста",
            description: "Выдели главные тезисы из текста",
            prompt: "Проанализируй текст ниже и выдели 5 главных тезисов."
        },
        {
            title: "Генерация текста",
            description: "Составь пояснительную записку или описание",
            prompt: "Составь техническое описание структуры реляционной базы данных для отчёта."
        },
        {
            title: "Объяснить простыми словами",
            description: "Разбери сложную тему на понятных примерах",
            prompt: "Объясни простыми словами, как работают внешние ключи (FOREIGN KEY) в SQLite."
        }
    ];

    const textarea = document.getElementById("request_text");
    const requestForm = document.querySelector('form[action="/send_request"]');
    if (!textarea || !requestForm) return;

    // Создаём контейнер для карточек-подсказок
    const suggestionsContainer = document.createElement("div");
    suggestionsContainer.id = "ai-prompt-suggestions";
    suggestionsContainer.setAttribute("aria-label", "Подсказки для запроса");
    suggestionsContainer.style.cssText = `
        display: none;
        flex-wrap: wrap;
        align-items: flex-start;
        justify-content: center;
        gap: 10px;
        width: 100%;
        max-width: 840px;
        margin: 0 auto 14px;
        padding: 0;
        border: none;
        background: transparent;
    `;

    // Генерируем карточки подсказок
    promptSuggestions.forEach((item) => {
        const card = document.createElement("button");
        card.type = "button"; // Чтобы клик по подсказке не отправлял форму сразу
        card.style.cssText = `
            display: flex;
            flex: 0 1 auto;
            flex-direction: column;
            align-items: flex-start;
            text-align: left;
            width: fit-content;
            max-width: min(100%, 260px);
            padding: 8px 10px;
            background-color: transparent;
            border: 1px solid transparent;
            border-radius: 8px;
            color: #1f2937;
            cursor: pointer;
            transition: color 0.2s, transform 0.1s;
        `;
        card.dataset.search = `${item.title} ${item.description} ${item.prompt}`.toLocaleLowerCase("ru");

        card.innerHTML = `
            <span style="font-size: 14px; font-weight: 600; color: #111827; margin-bottom: 4px;">${item.title}</span>
            <span style="font-size: 12px; font-weight: 400; color: #6b7280; line-height: 1.4;">${item.description}</span>
        `;

        card.addEventListener("mouseenter", () => {
            card.querySelector("span").style.color = "#2563eb";
            card.style.transform = "translateY(-1px)";
        });

        card.addEventListener("mouseleave", () => {
            card.querySelector("span").style.color = "#111827";
            card.style.transform = "none";
        });

        // Подстановка текста подсказки в поле ввода при клике
        card.addEventListener("click", () => {
            textarea.value = item.prompt;
            textarea.focus();
            suggestionsDismissed = true;
            updateSuggestions();
        });

        suggestionsContainer.appendChild(card);
    });

    const composer = requestForm.closest(".assistant-composer");
    if (!composer) return;
    composer.before(suggestionsContainer);

    textarea.setAttribute("aria-controls", suggestionsContainer.id);

    let isTextareaHovered = false;
    let isTextareaFocused = false;
    let isSuggestionsHovered = false;
    let suggestionsDismissed = false;
    let hideTimeout;

    function updateSuggestions() {
        const terms = textarea.value.trim().toLocaleLowerCase("ru").split(/\s+/).filter(Boolean);
        let hasMatches = false;

        suggestionsContainer.querySelectorAll("button").forEach((card) => {
            const matches = terms.every((term) => card.dataset.search.includes(term));
            card.style.display = matches ? "flex" : "none";
            hasMatches = hasMatches || matches;
        });

        const shouldShow = !suggestionsDismissed
            && (isTextareaHovered || isTextareaFocused || isSuggestionsHovered)
            && hasMatches;
        suggestionsContainer.style.display = shouldShow ? "flex" : "none";
        textarea.setAttribute("aria-expanded", String(shouldShow));
    }

    function scheduleUpdate() {
        window.clearTimeout(hideTimeout);
        hideTimeout = window.setTimeout(updateSuggestions, 200);
    }

    function keepSuggestionsVisible() {
        window.clearTimeout(hideTimeout);
        updateSuggestions();
    }

    textarea.addEventListener("mouseenter", () => {
        isTextareaHovered = true;
        keepSuggestionsVisible();
    });
    textarea.addEventListener("mouseleave", () => {
        isTextareaHovered = false;
        scheduleUpdate();
    });
    textarea.addEventListener("focus", () => {
        isTextareaFocused = true;
        keepSuggestionsVisible();
    });
    textarea.addEventListener("blur", () => {
        isTextareaFocused = false;
        scheduleUpdate();
    });
    textarea.addEventListener("input", () => {
        suggestionsDismissed = false;
        updateSuggestions();
    });
    suggestionsContainer.addEventListener("mouseenter", () => {
        isSuggestionsHovered = true;
        keepSuggestionsVisible();
    });
    suggestionsContainer.addEventListener("mouseleave", () => {
        isSuggestionsHovered = false;
        scheduleUpdate();
    });
    requestForm.addEventListener("submit", () => {
        suggestionsDismissed = true;
        updateSuggestions();
    });
});
