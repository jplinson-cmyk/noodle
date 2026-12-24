<?php

namespace App\Addons;

use App\Settings\Settings;

/**
 * The looks an administrator can install: eight colours for light, eight for dark and seven choices, nothing else.
 * All css is written here. A theme only fills in colours and picks from the lists below, and is checked each time it is printed.
 */
final class Theme
{
    private const COLOURS = ['accent', 'link', 'paper', 'surface', 'sunk', 'ink', 'muted', 'line'];

    /** The course page marks the section of this week, and the one an address points at, on its edge. */
    private const NO_LINE = '.card:not(:target),.drawer-panel{border-color:transparent}.card.border-s-accent{border-inline-start-color:var(--color-accent)}';

    /** Every choice with its css. An empty text is the look of Noodle itself. */
    private const CHOICES = [
        'topbar' => [
            'plain' => '',
            'line' => '.topbar{border-bottom:3px solid var(--color-accent-content)}',
            // Menus inside the bar get the colours of the page back, so those are kept under a second name first.
            'accent' => ':root{--page-ink:var(--color-ink);--page-link:var(--color-accent-content);--page-edge:var(--color-line-strong);--page-surface:var(--color-surface);--page-strong:var(--color-sunk-strong);--page-soft:var(--color-accent-soft);--page-muted:var(--color-muted)}'
                .'.topbar{--color-ink:#fff;--color-accent-content:#fff;--color-line-strong:#fff;--color-surface:var(--color-accent);--color-sunk-strong:var(--color-accent-hover);--color-accent-soft:var(--color-accent-active);--color-muted:var(--color-accent-active);border-bottom-color:transparent;color:#fff}'
                .'.topbar a>svg>rect{fill:rgb(255 255 255/.2)}'
                .'.topbar [role=switch]>:last-child{box-shadow:0 0 0 1px #fff}.topbar [role=switch][aria-checked=true]>:last-child{background:#fff}.topbar [role=switch][aria-checked=true]>:last-child>*{background:var(--color-accent)}'
                .'.topbar :is([popover],#messages-drawer,form[role=search]){--color-ink:var(--page-ink);--color-accent-content:var(--page-link);--color-line-strong:var(--page-edge);--color-surface:var(--page-surface);--color-sunk-strong:var(--page-strong);--color-accent-soft:var(--page-soft);--color-muted:var(--page-muted);color:var(--page-ink)}',
        ],
        'corners' => [
            'square' => ':root{--radius-sm:0;--radius-md:0;--radius-lg:0;--radius-xl:0;--radius-2xl:0;--corner-control:0;--corner-box:0}',
            'small' => '',
            'round' => ':root{--radius-sm:.5rem;--radius-md:1rem;--radius-lg:.75rem;--radius-xl:1rem;--radius-2xl:1.25rem;--corner-control:1.25rem;--corner-box:1.25rem}',
        ],
        'width' => [
            'column' => '',
            'wide' => '.frame>main{max-width:none}.frame:not(.frame-full) .reading{max-width:52rem}@media (width>=62rem){.frame:not(.frame-full){grid-template-columns:auto minmax(0,72rem) auto}}',
        ],
        'cards' => [
            'line' => '',
            'shadow' => self::NO_LINE.'.card,.drawer-panel{box-shadow:0 1px 2px rgb(0 0 0/.08),0 6px 20px rgb(0 0 0/.08)}.dark :is(.card,.drawer-panel){box-shadow:0 1px 3px rgb(0 0 0/.5)}',
            'flat' => self::NO_LINE,
        ],
        'heading' => [
            'plain' => '',
            // A page whose title is for screen readers only gets no empty band.
            'band' => '.page-header:has(h1:not(.sr-only)){--color-muted:var(--color-subtle);margin-bottom:1.5rem;padding:1rem clamp(1rem,3vw,1.5rem);border-radius:var(--radius-2xl);background:var(--color-accent-soft)}',
        ],
        'font' => [
            'standard' => '',
            'system' => ':root{--font-sans:system-ui,sans-serif}',
            'serif' => ':is(h1,h2,h3){font-family:"Palatino Linotype",Palatino,"Noto Serif",serif}',
            'rounded' => ':root{--font-sans:ui-rounded,"Trebuchet MS",sans-serif}',
        ],
        'login' => [
            'split' => '',
            'centre' => '.auth-grid{grid-template-columns:minmax(0,1fr)}.auth-side{display:none}.auth-grid>main{background:none}.auth-grid>main>div{max-width:30rem;padding:clamp(1.25rem,5vw,2.5rem);border:1px solid var(--color-line);border-radius:var(--radius-2xl);background:var(--color-surface)}',
        ],
    ];

    /** Places where Noodle's own css names a size instead of a variable. */
    private const CORNERS = '[data-flux-button]:not(.rounded-full,[data-flux-button-group] *),.pill,.topbar-icon,.strand{border-radius:var(--corner-control)}'
        .'[data-flux-menu],[data-flux-modal]>dialog:not([data-flux-flyout]){border-radius:var(--corner-box)}'
        .'.reading :is(code,pre){border-radius:var(--radius-sm)}@media (width>=62rem){.drawer-panel{border-radius:var(--corner-box)}}';

    /** Noodle's own css names a colour here. */
    private const FIXED = 'svg[viewBox="0 0 40 40"]>rect{fill:var(--color-accent)}'
        .'.dark [data-flux-button].bg-white:hover{background:var(--color-press)}.dark .reading a:hover{color:var(--color-link-hover)}'
        .'.dark .strand{background:var(--color-press)}'
        .':is(.bg-accent-soft,.bg-sunk-strong):not(.dark *){--color-line-strong:var(--color-subtle)}';

    /**
     * The same theme with nothing else in it, or a sentence about what is wrong.
     *
     * @param  array<mixed>  $theme
     * @return array{light: array<string, string>, dark: array<string, string>, choices: array<string, string>}
     */
    public static function check(array $theme): array
    {
        $clean = ['light' => [], 'dark' => [], 'choices' => []];

        foreach (['light', 'dark'] as $mode) {
            foreach (self::COLOURS as $name) {
                $colour = $theme[$mode][$name] ?? null;

                if (! is_string($colour) || ! preg_match('/^#[0-9a-f]{6}$/D', $colour)) {
                    throw new BadAddon(__('This theme cannot be used. Its colour ":name" for :mode mode is missing, or not written like #1761a8.', ['name' => $name, 'mode' => $mode]));
                }

                $clean[$mode][$name] = $colour;
            }
        }

        foreach (self::CHOICES as $name => $options) {
            $choice = $theme['choices'][$name] ?? null;

            if (! is_string($choice) || ! isset($options[$choice])) {
                throw new BadAddon(__('This theme cannot be used. Its choice ":name" must be one of these: :options.', ['name' => $name, 'options' => implode(', ', array_keys($options))]));
            }

            $clean['choices'][$name] = $choice;
        }

        if ($theme != $clean) {
            throw new BadAddon(__('This theme cannot be used. It holds something that is not a colour or a choice Noodle knows.'));
        }

        self::readable($clean);

        return $clean;
    }

    /** @return array<string, array<string, mixed>> id => noodle.json of every theme in the add-ons folder that can be used */
    public static function all(): array
    {
        $themes = [];

        foreach (glob(config('addons.folder').'/*/noodle.json') ?: [] as $file) {
            try {
                $manifest = Package::manifest((string) @file_get_contents($file));

                if ($manifest['kind'] === 'theme' && $manifest['id'] === basename(dirname($file))) {
                    $themes[$manifest['id']] = ['theme' => self::check($manifest['theme'])] + $manifest;
                }
            } catch (BadAddon) {
                continue;
            }
        }

        return $themes;
    }

    /** @return array{light: array<string, string>, dark: array<string, string>, choices: array<string, string>}|null the chosen theme, null for the look of Noodle itself */
    public static function current(): ?array
    {
        $id = Settings::get('theme');

        if (! config('addons.on') || ! is_string($id) || ! preg_match('/^[a-z]{3,20}$/D', $id)) {
            return null;
        }

        // The folder can move away between two pages, and a page without its theme is better than no page.
        $theme = json_decode((string) @file_get_contents(config('addons.folder')."/{$id}/noodle.json"), true)['theme'] ?? null;

        try {
            return is_array($theme) ? self::check($theme) : null;
        } catch (BadAddon) {
            return null;
        }
    }

    /** What goes into the page. Holds nothing of the theme but colours that passed check(). */
    public static function css(): string
    {
        $theme = self::current();

        if ($theme === null) {
            return '';
        }

        $css = '';

        foreach (['light' => ':root', 'dark' => '.dark'] as $mode => $where) {
            $css .= $where.'{';

            foreach (self::shades($theme[$mode], $mode === 'dark') as $name => $colour) {
                $css .= "--color-{$name}:{$colour};";
            }

            $css .= '}';
        }

        foreach ($theme['choices'] as $name => $choice) {
            $css .= self::CHOICES[$name][$choice];
        }

        return $css.self::FIXED.($theme['choices']['corners'] === 'small' ? '' : self::CORNERS);
    }

    /** How well a colour reads on another, from 1 to 21 (WCAG). Text needs 4.5. */
    public static function contrast(string $one, string $other): float
    {
        $light = array_map(function (string $colour): float {
            [$r, $g, $b] = array_map(function (int $part): float {
                $share = $part / 255;

                return $share <= 0.04045 ? $share / 12.92 : (($share + 0.055) / 1.055) ** 2.4;
            }, self::parts($colour));

            return 0.2126 * $r + 0.7152 * $g + 0.0722 * $b + 0.05;
        }, [$one, $other]);

        return max($light) / min($light);
    }

    /**
     * Every colour Noodle uses, worked out from the eight. The zinc ones are what Flux draws with.
     *
     * @param  array<string, string>  $colours
     * @return array<string, string>
     */
    private static function shades(array $colours, bool $dark): array
    {
        ['accent' => $accent, 'link' => $link, 'paper' => $paper, 'surface' => $surface, 'sunk' => $sunk, 'ink' => $ink, 'muted' => $muted, 'line' => $line] = $colours;

        $strong = self::mix($sunk, $dark ? '#ffffff' : '#000000', 0.06);
        $press = self::mix($strong, $dark ? '#ffffff' : '#000000', 0.08);
        $subtle = self::mix($muted, $ink, 0.5);

        return [
            'accent' => $accent,
            'accent-hover' => self::mix($accent, '#000000', 0.2),
            'accent-active' => self::mix($accent, '#000000', 0.4),
            'accent-content' => $link,
            // From the paper, or a tinted page would swallow it.
            'accent-soft' => $dark ? self::mix($accent, '#000000', 0.6) : self::mix($paper, $accent, 0.12),
            'link-hover' => self::mix($link, '#ffffff', 0.2),
            'paper' => $paper,
            'surface' => $surface,
            'sunk' => $sunk,
            'sunk-strong' => $strong,
            'press' => $press,
            'ink' => $ink,
            'subtle' => $subtle,
            'muted' => $muted,
            'line' => $line,
            'line-strong' => $muted,
            'neutral-soft' => $strong,
            'neutral-ink' => $ink,
            ...($dark ? [
                'zinc-300' => $muted, 'zinc-400' => $muted, 'zinc-500' => $muted, 'zinc-600' => $line,
                'zinc-700' => $surface, 'zinc-800' => $surface, 'zinc-900' => $paper, 'zinc-950' => $paper,
            ] : [
                'zinc-50' => $sunk, 'zinc-100' => $strong, 'zinc-200' => $line, 'zinc-300' => $press, 'zinc-400' => $muted, 'zinc-500' => $muted,
                'zinc-600' => $subtle, 'zinc-700' => $ink, 'zinc-800' => $ink, 'zinc-900' => $ink, 'zinc-950' => $ink,
            ]),
        ];
    }

    /** The colour with a share of another in it, the same sum as color-mix(in srgb). */
    private static function mix(string $colour, string $with, float $share): string
    {
        return '#'.implode('', array_map(
            fn (int $a, int $b) => sprintf('%02x', (int) round($a + ($b - $a) * $share)),
            self::parts($colour),
            self::parts($with),
        ));
    }

    /** @return list<int> red, green and blue */
    private static function parts(string $colour): array
    {
        return array_map(fn (string $part) => (int) hexdec($part), str_split(substr($colour, 1), 2));
    }

    /**
     * Text can be read in both modes, or the theme is refused with the pair that fails.
     *
     * @param  array{light: array<string, string>, dark: array<string, string>, choices: array<string, string>}  $theme
     */
    private static function readable(array $theme): void
    {
        foreach (['light', 'dark'] as $mode) {
            $dark = $mode === 'dark';
            // The red of error texts belongs to Noodle, white is the text on buttons.
            $shades = self::shades($theme[$mode], $dark) + ['error' => $dark ? '#eaada6' : '#ca3120', 'white' => '#ffffff'];
            $plain = ['paper', 'surface', 'sunk'];

            foreach ([
                'ink' => [...$plain, 'sunk-strong', 'accent-soft', 'press'],
                'subtle' => [...$plain, 'sunk-strong', 'accent-soft'],
                'accent-content' => [...$plain, 'sunk-strong', 'accent-soft'],
                // Also the edge of fields, which needs only 3. In light mode app.css uses subtle on the other two.
                'muted' => $dark ? [...$plain, 'sunk-strong', 'accent-soft'] : $plain,
                'error' => $plain,
                'white' => ['accent', 'accent-hover', 'accent-active'],
            ] as $text => $grounds) {
                foreach ($grounds as $ground) {
                    $contrast = self::contrast($shades[$text], $shades[$ground]);

                    if ($contrast < 4.5) {
                        throw new BadAddon(__('This theme cannot be used. In :mode mode the text colour ":text" is hard to read on ":ground": its contrast is :number and must be at least 4.5.', [
                            'mode' => $mode, 'text' => $text === 'accent-content' ? 'link' : $text, 'ground' => $ground, 'number' => number_format(floor($contrast * 100) / 100, 2),
                        ]));
                    }
                }
            }
        }
    }
}
