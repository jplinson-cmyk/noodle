const desktop = window.matchMedia('(min-width: 62rem)');
const roomForTwo = window.matchMedia('(min-width: 87.5rem)');

// Keeps the contents of <x-sticky-footer> in line with the page column.
function alignFooter() {
    const main = document.getElementById('main')?.getBoundingClientRect();

    if (main) {
        document.documentElement.style.setProperty('--column-start', `${main.left}px`);
        document.documentElement.style.setProperty('--column-width', `${main.width}px`);
    }
}

const columnObserver = new ResizeObserver(alignFooter);

function watchColumn() {
    const main = document.getElementById('main');

    columnObserver.disconnect();
    columnObserver.observe(document.body);
    if (main) columnObserver.observe(main);
}

watchColumn();
document.addEventListener('livewire:navigated', watchColumn);

const openSection = (field) => field.closest('.form-section > details')?.setAttribute('open', '');

// The browser cannot point at an empty required field inside a closed section, so it would refuse to save without a word.
document.addEventListener('invalid', (event) => openSection(event.target), true);

// After a failed save: open the form sections that hold an error and go to the first one.
let submitted = false;
document.addEventListener('submit', () => (submitted = true), true);
// "Save as draft" and "Save and show next" save without submitting the form.
document.addEventListener('click', ({ target }) => target.closest?.('form [wire\\:click^="save"]') && (submitted = true), true);

document.addEventListener('livewire:init', () => {
    window.Livewire.hook('morphed', ({ el }) => {
        // A checkbox has no invalid mark of its own, only its message.
        el.querySelectorAll('[aria-invalid="true"], [data-invalid], [data-flux-error]:not(.hidden)').forEach(openSection);

        if (submitted) el.querySelector('[aria-invalid="true"], [data-invalid]')?.focus();
        submitted = false;
    });

    // wire:confirm asks in <x-confirm-dialog>, not in the browser's own pop-up. Only a click on its button runs the action.
    window.Livewire.hook('directive.init', ({ el, directive }) => {
        if (directive.value !== 'confirm') return;

        el.__livewire_confirm = (action, instead) => {
            const dialog = document.getElementById('confirm-dialog');
            const question = el.getAttribute(directive.rawName);
            const pressed = el.matches('form') ? el.querySelector('[type="submit"]') : el;
            const label = pressed.cloneNode(true);
            const [act, destroy] = dialog.querySelectorAll('[data-confirm]');
            const destroys = /\b(delete|remove|erase)\b/i.test(question);
            const button = destroys ? destroy : act;

            instead();
            act.hidden = destroys;
            destroy.hidden = !destroys;
            dialog.querySelector('#confirm-question').textContent = question;

            // The button repeats what was pressed. An icon has a spoken name only, "Delete Essay 1": the first word will do.
            label.querySelectorAll('.sr-only').forEach((extra) => extra.remove());
            button.textContent = label.textContent.trim() || label.ariaLabel.split(' ')[0];
            button.onclick = () => {
                dialog.close();
                action();
            };
            // A menu has closed by now, so focus goes back to the button that opened it.
            dialog.onclose = () => (pressed.closest('ui-dropdown')?.querySelector('button') ?? pressed).focus();
            dialog.showModal();
        };
    });
});

// Flux remembers light and dark but not "system". partials/head.blade.php reads this one.
document.addEventListener('alpine:initialized', () => {
    window.Alpine.effect(() => {
        const choice = window.Flux?.appearance;

        try {
            if (choice) localStorage.setItem('noodle.appearance', choice);
        } catch {
            // The browser blocks storage: the choice lasts for this page only.
        }
    });
});

document.addEventListener('alpine:init', () => {
    // <x-drawer>
    window.Alpine.data('drawer', (side) => ({
        open: false,
        wide: desktop.matches,

        init() {
            this.open = this.$el.hasAttribute('data-open');
            this.$watch('open', () => this.$nextTick(alignFooter));
            alignFooter();
            const drawer = this.$el;
            this.resized = () => {
                this.wide = desktop.matches;
                this.open = drawer.startsOpen();
            };
            desktop.addEventListener('change', this.resized);
        },

        destroy() {
            desktop.removeEventListener('change', this.resized);
        },

        show() {
            this.open = true;
            this.remember('open');
            if (this.wide) this.$dispatch('drawer-opened', side);
            this.$nextTick(() => this.$refs.closer.focus());
        },

        hide() {
            this.open = false;
            this.remember('closed');
            this.$nextTick(() => this.$refs.opener.focus());
        },

        // Between 992 and 1400px there is room for one drawer.
        makeRoom(other) {
            if (other !== side && !roomForTwo.matches) this.open = false;
        },

        remember(state) {
            try {
                if (this.wide) localStorage.setItem(`drawer-${side}`, state);
            } catch {
                // The browser blocks storage: the drawer opens as usual next time.
            }
        },
    }));

    // <x-tabs>: links that do not fit move into the More menu.
    window.Alpine.data('tabRow', () => ({
        init() {
            this.observer = new ResizeObserver(() => this.fit());
            this.observer.observe(this.$el);
            // The first visit measures before the font has arrived, and the links then grow.
            document.fonts.ready.then(() => this.$el.isConnected && this.fit());
        },

        destroy() {
            this.observer.disconnect();
        },

        fit() {
            const { row, more, moreButton } = this.$refs;
            const tabs = [...row.querySelectorAll('[data-tab]')];
            const links = [...more.querySelectorAll('[data-more-item]')];
            let shown = tabs.length;

            tabs.forEach((tab) => (tab.hidden = false));
            more.hidden = links.length === tabs.length;

            while (shown > 0 && row.scrollWidth > row.clientWidth) {
                more.hidden = false;
                tabs[--shown].hidden = true;
            }

            links.forEach((link, i) => {
                link.hidden = i < shown;
                // Flux's arrow keys skip what is disabled, not what is hidden.
                link.toggleAttribute('disabled', link.hidden);
            });
            moreButton.classList.toggle('is-current', links.some((link) => !link.hidden && link.matches('[aria-current]')));
        },
    }));

    // <x-form-section>
    window.Alpine.data('formSection', () => ({
        allOpen: false,

        init() {
            this.count();
        },

        sections() {
            return [...this.$root.parentElement.querySelectorAll(':scope > .form-section > details')];
        },

        count() {
            this.allOpen = this.sections().every((section) => section.open);
        },

        toggleAll() {
            const open = !this.allOpen;

            this.sections().forEach((section) => (section.open = open));
        },
    }));

    // <x-file-input>. The form's submit buttons wait until the upload is done, or the file would be left out.
    window.Alpine.data('fileInput', () => ({
        progress: null,
        failed: false,

        init() {
            this.$watch('progress', (progress) => {
                this.$root
                    .closest('form')
                    ?.querySelectorAll('[type="submit"]')
                    .forEach((button) => (button.disabled = progress !== null));
            });
        },
    }));

    window.Alpine.data('markdownEditor', (previewUrl, token) => ({
        previewing: false,
        html: '',

        // Tell Livewire about text the buttons changed.
        changed() {
            this.$refs.text.dispatchEvent(new Event('input', { bubbles: true }));
            this.$refs.text.focus();
        },

        wrap(before, after = before) {
            const text = this.$refs.text;
            const { selectionStart: start, selectionEnd: end } = text;

            text.setRangeText(before + text.value.slice(start, end) + after, start, end, 'end');
            text.setSelectionRange(start + before.length, end + before.length);
            this.changed();
        },

        prefix(mark) {
            const text = this.$refs.text;
            const start = text.value.lastIndexOf('\n', text.selectionStart - 1) + 1;
            const lines = text.value.slice(start, text.selectionEnd).split('\n');

            text.setRangeText(lines.map((line) => mark + line).join('\n'), start, text.selectionEnd, 'end');
            this.changed();
        },

        async togglePreview() {
            if (this.previewing) {
                this.previewing = false;
                this.$nextTick(() => this.$refs.text.focus());

                return;
            }

            const response = await fetch(previewUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'text/html', 'X-CSRF-TOKEN': token },
                body: JSON.stringify({ text: this.$refs.text.value }),
            }).catch(() => null);

            this.html = response?.ok
                ? await response.text()
                : '<p>The preview could not load. Your text is still here.</p>';
            this.previewing = true;
        },
    }));
});
