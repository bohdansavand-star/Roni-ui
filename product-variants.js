(() => {
    "use strict";

    const details = document.getElementById("productDetails");

    if (!details) return;

    function showVariants() {
        const info = details.querySelector(".product-detail-info");

        if (!info || info.querySelector(".roni-variants")) return;

        if (
            typeof products === "undefined" ||
            !Array.isArray(products)
        ) return;

        const currentId = new URLSearchParams(
            location.search
        ).get("id");

        const current = products.find(
            item => item.id === currentId
        );

        if (!current) return;

        const note = info.querySelector(".product-detail-note");

        const group = current.variantGroup
            ? products.filter(item =>
                item.variantGroup === current.variantGroup &&
                item.size
            )
            : [];

        if (group.length < 2) {
            if (note && current.size) {
                const label = "Об’єм / вага: " + current.size;

                if (note.textContent !== label) {
                    note.textContent = label;
                }
            }

            return;
        }

        const block = document.createElement("div");

        block.className = "roni-variants";

        const label = document.createElement("p");

        label.className = "roni-variants-label";
        label.textContent = "Оберіть об’єм / вагу";

        block.append(label);

        const links = document.createElement("div");

        links.className = "roni-variants-options";
        links.setAttribute("role", "group");
        links.setAttribute(
            "aria-label",
            "Доступні об’єми та вага"
        );

        const sortSize = value => {
            const match = String(value).match(
                /(\d+(?:[.,]\d+)?)\s*(кг|л|мл|г)/i
            );

            if (!match) return Infinity;

            const n = Number(match[1].replace(",", "."));

            return /^(кг|л)$/i.test(match[2])
                ? n * 1000
                : n;
        };

        group
            .sort((a, b) => sortSize(a.size) - sortSize(b.size))
            .forEach(item => {

                const link = document.createElement("a");

                link.className = "roni-variant";

                link.href =
                    "product.html?id=" +
                    encodeURIComponent(item.id);

                link.textContent =
                    item.variantLabel || item.size;

                link.setAttribute(
                    "aria-label",
                    item.name
                );

                if (item.id === current.id) {
                    link.classList.add("is-current");

                    link.setAttribute(
                        "aria-current",
                        "page"
                    );
                }

                links.append(link);
            });

        block.append(links);

        if (note) {
            note.hidden = true;
            note.before(block);
        } else {
            const price = info.querySelector(
                ".product-detail-price"
            );

            if (price) {
                price.after(block);
            } else {
                info.append(block);
            }
        }
    }

    const observer = new MutationObserver(showVariants);

    observer.observe(details, {
        childList: true,
        subtree: true
    });

    showVariants();

})();