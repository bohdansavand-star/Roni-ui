"use strict";

const $ = id => document.getElementById(id);
const html = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);
const money = value => Number(value).toFixed(2) + " ₴";
const quantity = value => Math.min(99, Math.max(1, Math.trunc(Number(value) || 1)));
const CART_KEY = "roniGuestCart";
const isProductPage = Boolean($("productDetails"));
const categoryNames = {
    all: "Обирай найкраще", kitchen: "Для кухні", bathroom: "Для ванної",
    laundry: "Для прання", hygiene: "Гігієна", home: "Для дому"
};

let products = [];
let cart = {};
let currentCategory = "all";
let catalogLoaded = false;
let catalogFailed = false;
let order = null;
let submitting = false;
let requestIdentity = null;
let toastTimer;
let previousFocus = null;

function makeRequestId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function getProduct(id) {
    return products.find(product => product.id === id);
}

function readCart() {
    try {
        const saved = JSON.parse(localStorage.getItem(CART_KEY) || "{}");
        return Object.fromEntries(Object.entries(saved).filter(([id, count]) =>
            /^product-[\w-]+$/.test(id) && Number.isInteger(count) && count > 0 && count <= 99
        ));
    } catch {
        return {};
    }
}

function saveCart() {
    try {
        localStorage.setItem(CART_KEY, JSON.stringify(cart));
    } catch {
        showToast("Кошик збережено лише на час цього перегляду.");
    }
}

function cartProducts() {
    return Object.entries(cart).map(([id, count]) => ({
        product: getProduct(id), quantity: count
    })).filter(item => item.product);
}

function imageMarkup(product) {
    const fallback = '<div class="bottle"><b>RoNi</b><small>CLEAN &amp; CARE</small></div>';
    return product.image
        ? '<img class="product-real-image" src="' + html(product.image) + '" alt="' + html(product.name) + '" loading="lazy">'
        : fallback;
}

function productHref(id) {
    return "product.html?id=" + encodeURIComponent(id);
}

function renderCatalog() {
    const grid = $("catalogProducts");
    if (!grid) return;
    const title = document.querySelector("#catalog h2");
    title.textContent = categoryNames[currentCategory];
    document.querySelectorAll(".catalog-filter button").forEach(button => {
        const active = button.dataset.category === currentCategory;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });

    if (!catalogLoaded) {
        $("catalogStatus").textContent = catalogFailed
            ? "Не вдалося завантажити каталог. Оновіть сторінку."
            : "Завантажуємо каталог…";
        grid.innerHTML = "";
        return;
    }

    const visible = products.filter(product => currentCategory === "all" ||
        product.categories?.includes(currentCategory));
    $("catalogStatus").textContent = visible.length ? "" : "У цій категорії поки немає товарів.";
    grid.innerHTML = visible.map(product => {
        const id = html(product.id);
        const name = html(product.name);
        return `
            <article class="product-card" id="${id}">
                <a class="product-preview" href="${productHref(product.id)}" aria-label="Переглянути: ${name}">
                    <div class="product-image">${imageMarkup(product)}</div>
                </a>
                <div class="product-info">
                    <h3><a href="${productHref(product.id)}">${name}</a></h3>
                    <p class="price">${money(product.price)}</p>
                    <div class="product-actions">
                        <button class="buy-button" type="button" data-buy="${id}">Купити</button>
                        <button class="add-cart-btn" type="button" data-add="${id}" aria-label="Додати в кошик: ${name}">＋</button>
                    </div>
                </div>
            </article>`;
    }).join("");
}

function setCategory(name) {
    currentCategory = Object.hasOwn(categoryNames, name) ? name : "all";
    renderCatalog();
}

function setupNavigation() {
    // Оригінальна анімація перегортання сторінок: 35px + 450ms.
    const pageNames = ["home", "catalog", "about", "delivery"];
    const main = document.querySelector("main");
    const nav = document.querySelector("header nav");
    const navLinks = [...nav.querySelectorAll("a")];
    const stage = document.createElement("main");
    stage.className = "roni-page-stage";
    const pages = {};
    const homeElements = [...main.children].filter(element =>
        !["catalog", "about", "delivery"].includes(element.id));
    const footer = $("contacts");

    for (const name of pageNames) {
        const page = document.createElement("section");
        page.className = "roni-page";
        page.dataset.page = name;
        if (name === "home") page.append(...homeElements, footer);
        else page.append($(name));
        pages[name] = page;
        stage.append(page);
    }
    main.replaceWith(stage);

    const indicator = document.createElement("span");
    indicator.className = "nav-indicator";
    nav.append(indicator);
    let activePage = null;
    let transitionTimer;

    function updateIndicator() {
        const link = navLinks.find(link => link.hash === "#" + activePage);
        if (!link) return;
        indicator.style.width = link.offsetWidth + "px";
        indicator.style.left = link.offsetLeft + "px";
    }

    function showPage(name, animate = true) {
        if (!pages[name]) name = "home";
        const old = pages[activePage];
        const next = pages[name];

        if (name !== activePage) {
            clearTimeout(transitionTimer);
            const direction = pageNames.indexOf(name) > pageNames.indexOf(activePage) ? 1 : -1;
            for (const page of Object.values(pages)) {
                if (page !== old && page !== next) {
                    page.classList.remove("active");
                    page.style.cssText = "";
                }
            }
            if (old) {
                old.classList.remove("active");
                old.style.transform = `translateX(${-direction * 35}px)`;
                old.style.opacity = "0";
            }

            const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
            if (old && animate && !reduced) {
                next.style.transition = "none";
                next.style.transform = `translateX(${direction * 35}px)`;
                next.style.opacity = "0";
                next.classList.add("active");
                void next.offsetHeight;
                next.style.transition = "";
                next.style.transform = "translateX(0)";
                next.style.opacity = "1";
            } else {
                next.style.cssText = "";
                next.classList.add("active");
            }
            next.scrollTop = 0;
            activePage = name;
            transitionTimer = setTimeout(() => {
                for (const page of Object.values(pages)) {
                    if (page !== pages[activePage]) page.style.cssText = "";
                }
            }, 450);
        }

        for (const [key, page] of Object.entries(pages)) {
            page.inert = key !== name;
        }
        navLinks.forEach(link => {
            const active = link.hash === "#" + name;
            link.classList.toggle("active", active);
            if (active) link.setAttribute("aria-current", "page");
            else link.removeAttribute("aria-current");
        });
        updateIndicator();
    }

    function readRoute(animate = true) {
        const [raw, query = ""] = location.hash.slice(1).split("?");
        if (raw === "contacts") {
            showPage("home", animate);
            footer.scrollIntoView({ block: "start" });
        } else {
            const name = pageNames.includes(raw) ? raw : "home";
            if (name === "catalog") setCategory(new URLSearchParams(query).get("category") || "all");
            showPage(name, animate);
        }
    }

    function navigate(name, category = "all") {
        const hash = "#" + name + (name === "catalog" && category !== "all"
            ? "?category=" + encodeURIComponent(category) : "");
        if (location.hash !== hash) history.pushState({}, "", hash);
        readRoute();
        if (name !== "contacts") pages[activePage].scrollTop = 0;
    }

    window.addEventListener("popstate", () => readRoute());
    window.addEventListener("hashchange", () => readRoute());
    window.addEventListener("resize", updateIndicator);
    document.fonts?.ready.then(updateIndicator);
    readRoute(false);
    return navigate;
}

const navigate = isProductPage
    ? (name, category = "all") => {
        location.href = "index.html#" + name + (name === "catalog" && category !== "all"
            ? "?category=" + encodeURIComponent(category) : "");
    }
    : setupNavigation();

// Кошик працює без акаунта; у localStorage лише ID і кількість.
function renderCart() {
    const items = cartProducts();
    const count = items.reduce((sum, item) => sum + item.quantity, 0);
    const total = items.reduce((sum, item) => sum + item.quantity * item.product.price, 0);
    $("cartCount").textContent = count;
    $("cartTotal").textContent = money(total);
    $("emptyCart").hidden = count !== 0;
    $("checkoutButton").disabled = !count || !catalogLoaded;
    $("cartItems").innerHTML = items.map(({ product, quantity: amount }) => `
        <div class="cart-item">
            <div class="cart-item-info">
                <h3>${html(product.name)}</h3>
                <p>${money(product.price)} × ${amount}</p>
            </div>
            <div class="cart-item-controls">
                <button type="button" class="quantity-btn" data-minus="${html(product.id)}" aria-label="Зменшити кількість">−</button>
                <span>${amount}</span>
                <button type="button" class="quantity-btn" data-plus="${html(product.id)}" aria-label="Збільшити кількість">+</button>
                <button type="button" class="remove-cart-item" data-remove="${html(product.id)}">Видалити</button>
            </div>
        </div>`).join("");
}

function changeCart(id, amount) {
    if (!getProduct(id)) return;
    const count = Math.min(99, (cart[id] || 0) + amount);
    if (count > 0) cart[id] = count;
    else delete cart[id];
    saveCart();
    renderCart();
}

function showToast(message) {
    clearTimeout(toastTimer);
    $("toast").textContent = message;
    $("toast").hidden = false;
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 2200);
}

function openCart() {
    closeSearch(false);
    previousFocus = document.activeElement;
    $("cartPanel").hidden = $("cartOverlay").hidden = false;
    renderCart();
    $("cartClose").focus();
}

function closeCart(restore = true) {
    if ($("cartPanel").hidden) return;
    $("cartPanel").hidden = $("cartOverlay").hidden = true;
    if (restore) previousFocus?.focus();
}

// Mini-сторінка товару та спільна форма для кошика.
function orderItems() {
    if (!order) return [];
    if (order.mode === "single") {
        return [{ product: order.product, quantity: quantity($("orderQuantity").value) }];
    }
    return order.items;
}

function renderOrderTotal() {
    const total = orderItems().reduce((sum, item) => sum + item.product.price * item.quantity, 0);
    $("orderTotal").textContent = money(total);
}

function updateDeliveryLabel() {
    const method = $("deliveryMethod").value;
    $("deliveryAddressLabel").textContent = ({
        "nova-post": "Номер відділення Нової пошти",
        "nova-locker": "Номер поштомату Нової пошти",
        courier: "Адреса доставки (вулиця, будинок, квартира)"
    })[method] || "Номер відділення / поштомату або адреса";
    $("deliveryAddress").placeholder = method === "courier" ? "Вулиця, будинок, квартира" : "Наприклад, 12";
}

function openOrder(product = null, initialQuantity = 1) {
    const currentItems = cartProducts();
    if (!product && !currentItems.length) return;
    closeCart(false);
    closeSearch(false);
    order = product
        ? { mode: "single", product }
        : { mode: "cart", items: currentItems };
    requestIdentity = null;
    const form = $("orderForm");
    form.reset();
    $("orderQuantity").value = quantity(initialQuantity);
    form.hidden = false;
    $("orderSuccess").hidden = true;
    $("orderSummary").hidden = false;
    $("orderStatus").textContent = "";
    $("orderSubmit").disabled = false;
    $("orderSubmit").textContent = "Надіслати замовлення";
    $("quantityField").hidden = !product;
    $("orderQuantity").disabled = !product;
    $("orderTitle").textContent = product ? "Замовити товар" : "Оформлення замовлення";

    $("orderSummary").innerHTML = product
        ? `<div class="order-product">
            <div class="product-image">${imageMarkup(product)}</div>
            <div><h3>${html(product.name)}</h3><p>${html(product.description)}</p><strong>${money(product.price)}</strong></div>
           </div>`
        : currentItems.map(item => `<div class="order-line">
            <span>${html(item.product.name)} × ${item.quantity}</span>
            <strong>${money(item.product.price * item.quantity)}</strong>
           </div>`).join("");

    updateDeliveryLabel();
    renderOrderTotal();
    if (!$("orderModal").open) $("orderModal").showModal();
    $("customerName").focus();
}

function closeOrder() {
    if (!submitting && $("orderModal").open) $("orderModal").close();
}

$("orderQuantity").addEventListener("input", renderOrderTotal);
$("deliveryMethod").addEventListener("change", updateDeliveryLabel);
$("orderClose").addEventListener("click", closeOrder);
$("orderDone").addEventListener("click", closeOrder);
$("orderModal").addEventListener("cancel", event => {
    if (submitting) event.preventDefault();
});
$("orderModal").addEventListener("close", () => { order = null; });

$("orderForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (!order || submitting) return;

    const data = Object.fromEntries(new FormData(event.currentTarget));
    const phone = data.phone.trim();
    const digits = phone.replace(/\D/g, "");
    if (!/^[+\d\s().-]+$/.test(phone) || digits.length < 9 || digits.length > 15) {
        $("orderStatus").textContent = "Вкажіть дійсний номер телефону.";
        $("customerPhone").focus();
        return;
    }

    const items = orderItems();
    const payload = {
        items: items.map(item => ({ id: item.product.id, quantity: item.quantity })),
        name: data.name.trim(), phone, city: data.city.trim(),
        delivery: data.delivery, address: data.address.trim(),
        comment: data.comment.trim(), consent: data.consent === "on"
    };
    if (!payload.name || !payload.city || !payload.address) {
        $("orderStatus").textContent = "Заповніть усі обов'язкові поля.";
        return;
    }

    // При повторній спробі з такими самими даними використовуємо той самий ID.
    const fingerprint = JSON.stringify(payload);
    if (requestIdentity?.fingerprint !== fingerprint) {
        requestIdentity = { fingerprint, id: makeRequestId() };
    }
    payload.requestId = requestIdentity.id;

    submitting = true;
    $("orderSubmit").disabled = true;
    $("orderClose").disabled = true;
    $("orderSubmit").textContent = "Надсилаємо…";
    $("orderStatus").textContent = "";

    try {
        const response = await fetch("/api/orders", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.message || "Не вдалося надіслати замовлення.");
        }

        // Купівля одного товару не змінює кошик.
        // Після успішного замовлення з кошика прибираємо лише замовлені кількості.
        if (order.mode === "cart") {
            for (const item of items) {
                const remaining = (cart[item.product.id] || 0) - item.quantity;
                if (remaining > 0) cart[item.product.id] = remaining;
                else delete cart[item.product.id];
            }
            saveCart();
            renderCart();
        }

        $("orderForm").hidden = $("orderSummary").hidden = true;
        $("orderReceipt").textContent = "Номер замовлення: " + result.orderId;
        $("orderSuccess").hidden = false;
        $("orderDone").focus();
    } catch (error) {
        $("orderStatus").textContent = error.message || "Помилка з'єднання. Спробуйте ще раз.";
    } finally {
        submitting = false;
        $("orderSubmit").disabled = false;
        $("orderClose").disabled = false;
        $("orderSubmit").textContent = "Надіслати замовлення";
    }
});

// Пошук використовує всі реальні товари з products.json.
function renderSearch() {
    const query = $("searchInput").value
        .trim()
        .toLocaleLowerCase("uk");

    const found = products.filter(product =>
        [
            product.name,
            product.category,
            product.description
        ]
            .join(" ")
            .toLocaleLowerCase("uk")
            .includes(query)
    );

    $("searchCaption").textContent = !catalogLoaded
        ? (catalogFailed
            ? "Каталог недоступний"
            : "Завантажуємо каталог…")
        : query
            ? "Знайдено товарів: " + found.length
            : "Товари RoNi";

    $("searchResults").innerHTML = found.length

        ? found.map(product => {

            const photo = product.image
                ? `<img
                    src="${html(product.image)}"
                    alt=""
                    loading="lazy"
                >`
                : `<span class="search-result-placeholder">
                    RoNi
                </span>`;

            return `
                <a class="search-result"
                   href="${productHref(product.id)}">

                    <div class="search-result-photo">
                        ${photo}
                    </div>

                    <div class="search-result-info">

                        <h3>${html(product.name)}</h3>

                        <p>${html(
                product.category || "Продукція RoNi"
            )}</p>

                    </div>

                    <strong class="search-result-price">
                        ${money(product.price)}
                    </strong>

                </a>
            `;

        }).join("")

        : '<p class="search-empty">Товарів не знайдено.</p>';
}

function openSearch() {
    closeCart(false);
    previousFocus = document.activeElement;
    $("searchOverlay").classList.add("active");
    $("searchInput").value = "";
    renderSearch();
    $("searchInput").focus();
}

function closeSearch(restore = true) {
    if (!$("searchOverlay").classList.contains("active")) return;
    $("searchOverlay").classList.remove("active");
    if (restore) previousFocus?.focus();
}

$("searchOpen").addEventListener("click", openSearch);
$("searchClose").addEventListener("click", () => closeSearch());
$("searchInput").addEventListener("input", renderSearch);

document.addEventListener("click", event => {
    const button = event.target.closest("button, a");
    if (event.target === $("cartOverlay")) return closeCart();
    if (event.target === $("searchOverlay")) return closeSearch();
    if (!button) return;

    if (button.hasAttribute("data-open-cart")) {
        event.preventDefault();
        openCart();
    } else if (button.id === "cartClose") {
        closeCart();
    } else if (button.id === "checkoutButton") {
        openOrder();
    } else if (button.dataset.buy) {
        const product = getProduct(button.dataset.buy);
        if (product) openOrder(product, button.hasAttribute("data-product-detail") ? detailQuantity() : 1);
    } else if (button.dataset.add) {
        const product = getProduct(button.dataset.add);
        if (!product) return;
        if ((cart[product.id] || 0) >= 99) return showToast("У кошику вже 99 одиниць цього товару.");
        const amount = button.hasAttribute("data-product-detail") ? detailQuantity() : 1;
        changeCart(product.id, amount);
        showToast("Додано до кошика");
    } else if (button.dataset.plus) {
        changeCart(button.dataset.plus, 1);
    } else if (button.dataset.minus) {
        changeCart(button.dataset.minus, -1);
    } else if (button.dataset.remove) {
        delete cart[button.dataset.remove];
        saveCart();
        renderCart();
    } else if (button.dataset.category) {
        event.preventDefault();
        navigate("catalog", button.dataset.category);
    } else if (button.tagName === "A" && ["#home", "#catalog", "#about", "#delivery", "#contacts"].includes(button.getAttribute("href"))) {
        event.preventDefault();
        navigate(button.hash.slice(1));
    }
});

document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !$("orderModal").open) {
        closeCart();
        closeSearch();
    }
    // Не даємо Tab перейти під відкритий кошик/пошук.
    const container = !$("cartPanel").hidden ? $("cartPanel")
        : $("searchOverlay").classList.contains("active") ? $("searchOverlay") : null;
    if (event.key !== "Tab" || !container || $("orderModal").open) return;
    const controls = [...container.querySelectorAll("button:not(:disabled), input:not(:disabled), a[href]")]
        .filter(element => element.getClientRects().length);
    if (!controls.length) return;
    if (event.shiftKey && (document.activeElement === controls[0] || !container.contains(document.activeElement))) {
        event.preventDefault();
        controls.at(-1).focus();
    } else if (!event.shiftKey && (document.activeElement === controls.at(-1) || !container.contains(document.activeElement))) {
        event.preventDefault();
        controls[0].focus();
    }
});

document.addEventListener("error", event => {
    const img = event.target;
    if (img instanceof HTMLImageElement && img.classList.contains("product-real-image")) {
        if (img.closest(".product-detail-image")) {
            const wrapper = document.createElement("div");
            wrapper.innerHTML = detailFallback(img.alt);
            img.replaceWith(wrapper.firstElementChild);
            return;
        }
        const fallback = document.createElement("div");
        fallback.className = "bottle";
        fallback.innerHTML = "<b>RoNi</b><small>CLEAN &amp; CARE</small>";
        img.replaceWith(fallback);
    }
}, true);

window.addEventListener("storage", event => {
    if (event.key === CART_KEY || event.key === null) {
        cart = readCart();
        renderCart();
    }
});

// Окрема сторінка кожного товару: product.html?id=product-1.
function detailFallback(name) {
    return `<div class="product-detail-bottle">
        <div class="product-detail-bottle-cap"></div>
        <div class="product-detail-bottle-label">
            <span class="product-detail-brand">RoNi</span>
            <span class="product-detail-brand-line"></span>
            <span class="product-detail-bottle-name">${html(name)}</span>
            <span class="product-detail-brand-small">CLEAN &amp; CARE</span>
        </div>
    </div>`;
}

function detailQuantity() {
    const input = $("productQuantity");
    const amount = quantity(input?.value);
    if (input) input.value = amount;
    return amount;
}

function renderProduct() {
    const container = $("productDetails");
    if (!container) return;
    const product = getProduct(new URLSearchParams(location.search).get("id"));
    if (!product) {
        container.innerHTML = `<div class="product-not-found">
            <h2>${catalogFailed ? "Не вдалося завантажити каталог" : "Товар не знайдено"}</h2>
            <a href="index.html#catalog">Повернутися до каталогу</a>
        </div>`;
        return;
    }
    document.title = product.name + " — RoNi";
    $("productBreadcrumb").textContent = product.name;
    const name = html(product.name);
    const id = html(product.id);
    const image = product.image
        ? `<img src="${html(product.image)}" alt="${name}" class="product-real-image">`
        : detailFallback(product.name);

    container.innerHTML = `<section class="product-detail">
        <div class="product-detail-visual">
            <div class="product-detail-image">
                ${image}
                <span class="product-detail-visual-caption">RONI COLLECTION</span>
            </div>
        </div>
        <div class="product-detail-info">
            <p class="product-detail-category">${html(product.category)}</p>
            <h1>${name}</h1>
            <div class="product-detail-divider"></div>
            <p class="product-detail-description">${html(product.description)}</p>
            <div class="product-detail-price">${Number(product.price).toFixed(2)} <span>₴</span></div>
            <p class="product-detail-note">Об'єм та додаткові характеристики уточнюються.</p>
            <div class="product-detail-quantity">
                <label for="productQuantity">Кількість</label>
                <div class="product-quantity-control">
                    <button type="button" id="quantityMinus" aria-label="Зменшити кількість">−</button>
                    <input type="number" id="productQuantity" min="1" max="99" value="1">
                    <button type="button" id="quantityPlus" aria-label="Збільшити кількість">+</button>
                </div>
            </div>
            <div class="product-detail-actions">
                <button type="button" class="product-detail-add" data-add="${id}" data-product-detail>Додати в кошик</button>
                <button type="button" class="product-detail-buy" data-buy="${id}" data-product-detail>Купити</button>
            </div>
            <div class="product-detail-benefits">
                <div><span>✦</span><p>Продукція RoNi</p></div>
                <div><span>✦</span><p>Зручне оформлення замовлення</p></div>
            </div>
        </div>
    </section>`;
    $("quantityMinus").addEventListener("click", () => {
        $("productQuantity").value = quantity(detailQuantity() - 1);
    });
    $("quantityPlus").addEventListener("click", () => {
        $("productQuantity").value = quantity(detailQuantity() + 1);
    });
    $("productQuantity").addEventListener("change", detailQuantity);
}

(async function init() {
    cart = readCart();
    try {
        const response = await fetch("products.json", { cache: "no-store" });
        if (!response.ok) throw new Error("Catalog unavailable");
        const data = await response.json();
        if (!Array.isArray(data)) throw new Error("Invalid catalog");
        products = data;
        catalogLoaded = true;
        cart = Object.fromEntries(Object.entries(cart).filter(([id]) => getProduct(id)));
        saveCart();
    } catch (error) {
        console.error("RoNi: не вдалося завантажити каталог", error);
        catalogFailed = true;
    }
    renderCatalog();
    renderProduct();
    renderCart();
    renderSearch();
})();
