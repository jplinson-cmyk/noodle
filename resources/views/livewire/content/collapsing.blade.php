{{-- Inside x-data: which sections are closed. The course page and the course index both include it and tell each other. Needs $collapsed. --}}
        collapsed: @js(array_values($collapsed)),
        keep(ids) {
            this.collapsed = ids;
            $wire.rememberCollapsed(ids);
            $dispatch('sections-collapsed', ids);
        },
        flip(id) { this.keep(this.collapsed.includes(id) ? this.collapsed.filter((other) => other !== id) : [...this.collapsed, id]); },
        anyOpen(ids) { return ids.some((id) => ! this.collapsed.includes(id)); },
        flipAll(ids) { this.keep([...this.collapsed.filter((id) => ! ids.includes(id)), ...(this.anyOpen(ids) ? ids : [])]); },
