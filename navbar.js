document.addEventListener("DOMContentLoaded", () => {
    const currentPage = window.location.pathname.split("/").pop() || "assistant.html";
    const nav = document.createElement("nav");
    nav.id = "auto-main-navbar";
    nav.setAttribute("aria-label", "Главная навигация");
    nav.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        height: 56px;
        background-color: #ffffff;
        border-bottom: 1px solid #e5e7eb;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.05);
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0 24px;
        font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
        z-index: 1050;
    `;

    const brand = document.createElement("a");
    brand.href = "assistant.html";
    brand.textContent = "AI-Assistant";
    brand.style.cssText = `
        font-size: 18px;
        font-weight: 700;
        color: #111827;
        text-decoration: none;
    `;

    const linksContainer = document.createElement("div");
    linksContainer.style.cssText = `
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 0;
        border: none;
        background: transparent;
    `;

    function clearLinks() {
        while (linksContainer.firstChild) {
            linksContainer.removeChild(linksContainer.firstChild);
        }
    }

    function createLink(title, href, isDanger) {
        const link = document.createElement("a");
        link.href = href;
        link.textContent = title;

        const isActive = currentPage === href;
        const baseColor = isDanger ? "#dc2626" : (isActive ? "#2563eb" : "#374151");
        const baseBg = isActive ? "#eff6ff" : "transparent";

        link.style.cssText = `
            padding: 6px 12px;
            border-radius: 8px;
            font-size: 14px;
            font-weight: ${isActive ? "600" : "500"};
            color: ${baseColor};
            background-color: ${baseBg};
            text-decoration: none;
            transition: background-color 0.2s, color 0.2s;
        `;

        link.addEventListener("mouseenter", () => {
            link.style.backgroundColor = isDanger ? "#fef2f2" : "#f3f4f6";
        });

        link.addEventListener("mouseleave", () => {
            link.style.backgroundColor = baseBg;
        });

        return link;
    }

    function showGuestLinks() {
        clearLinks();
        linksContainer.appendChild(createLink("Авторизация", "login.html", false));
        linksContainer.appendChild(createLink("Регистрация", "register.html", false));
    }

    function showSessionError() {
        clearLinks();
        const status = document.createElement("span");
        status.textContent = "Состояние сессии недоступно";
        status.setAttribute("role", "status");
        status.style.cssText = "color: #b91c1c; font-size: 13px;";
        linksContainer.appendChild(status);
    }

    function showUserMenu(username) {
        clearLinks();

        const userMenu = document.createElement("div");
        userMenu.style.cssText = "position: relative; padding: 0; border: 0; border-radius: 0; background: transparent;";

        const userButton = document.createElement("button");
        userButton.type = "button";
        userButton.setAttribute("aria-haspopup", "true");
        userButton.setAttribute("aria-expanded", "false");
        userButton.setAttribute("aria-controls", "navbar-user-menu");
        userButton.style.cssText = `
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 6px 12px;
            border: 1px solid #e5e7eb;
            border-radius: 999px;
            background: transparent;
            color: #111827;
            font-size: 14px;
            font-weight: 600;
            cursor: pointer;
        `;

        const usernameText = document.createElement("span");
        usernameText.textContent = username;
        const arrow = document.createElement("span");
        arrow.textContent = "▾";
        arrow.setAttribute("aria-hidden", "true");
        userButton.append(usernameText, arrow);

        const dropdown = document.createElement("div");
        dropdown.id = "navbar-user-menu";
        dropdown.style.cssText = `
            position: absolute;
            top: calc(100% + 8px);
            right: 0;
            z-index: 1;
            display: none;
            min-width: 180px;
            padding: 6px;
            border: 1px solid #e5e7eb;
            border-radius: 8px;
            background: #ffffff;
            box-shadow: 0 4px 12px rgba(0, 0, 0, 0.12);
        `;

        dropdown.appendChild(createLink("Личный кабинет", "profile.html", false));
        dropdown.appendChild(createLink("Выход", "/logout", true));
        dropdown.style.flexDirection = "column";

        function openMenu() {
            dropdown.style.display = "flex";
            userButton.setAttribute("aria-expanded", "true");
        }

        function closeMenu() {
            dropdown.style.display = "none";
            userButton.setAttribute("aria-expanded", "false");
        }

        userMenu.addEventListener("mouseenter", openMenu);
        userMenu.addEventListener("mouseleave", () => {
            if (!userMenu.contains(document.activeElement)) {
                closeMenu();
            }
        });
        userMenu.addEventListener("focusin", openMenu);
        userMenu.addEventListener("focusout", (event) => {
            if (!userMenu.contains(event.relatedTarget)) {
                closeMenu();
            }
        });
        userButton.addEventListener("click", openMenu);
        userButton.addEventListener("keydown", (event) => {
            if (event.key === "Escape") {
                closeMenu();
                userButton.focus();
            }
        });

        userMenu.append(userButton, dropdown);
        linksContainer.appendChild(userMenu);
    }

    nav.appendChild(brand);
    nav.appendChild(linksContainer);

    document.body.prepend(nav);
    const currentPaddingTop = parseInt(window.getComputedStyle(document.body).paddingTop, 10) || 0;
    document.body.style.paddingTop = `${currentPaddingTop + 68}px`;

    fetch("/api/session", { cache: "no-store" })
        .then((response) => {
            if (!response.ok) {
                throw new Error(`Не удалось получить сессию: ${response.status}`);
            }
            return response.json();
        })
        .then((session) => {
            if (typeof session.username === "string" && session.username.length > 0) {
                showUserMenu(session.username);
            } else {
                showGuestLinks();
            }
        })
        .catch((error) => {
            console.error("Не удалось загрузить данные навигации:", error);
            showSessionError();
        });
});
