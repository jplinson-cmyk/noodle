{{--
    One sheet of A4: $certificate has the settings, $issued the person, and $level is the level of its heading.
    --u is one millimetre of the paper. It follows the width of the sheet, so a small example looks the same as the print.
    The colours are its own, so it prints the same in dark mode and under every theme.
--}}
@php
    $logo = App\Settings\SiteImages::url('logo');
    $site = App\Settings\Settings::get('site_name');
    $check = route('certificates.check', $issued->spacedCode());
@endphp

@once
    <style>
        .certificate { --fit: 1; container-type: inline-size; position: relative; isolation: isolate; width: 100%; overflow: hidden; break-inside: avoid; background: #fff; color: #27303a; color-scheme: light; font-family: 'Noto Sans', ui-sans-serif, system-ui, sans-serif; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
        .certificate-landscape { --u: calc(100cqw / 297); aspect-ratio: 297 / 210; }
        .certificate-portrait { --u: calc(100cqw / 210); aspect-ratio: 210 / 297; }
        .certificate-frame { --tone: #24534a; }
        .certificate-ribbon { --tone: #8c2f39; }
        .certificate-band { --tone: #234a7c; }

        .certificate-page { position: absolute; inset: 0; display: flex; flex-direction: column; gap: calc(5 * var(--u)); padding: calc(20 * var(--u)) calc(24 * var(--u)) calc(18 * var(--u)); text-align: center; }
        .certificate-brand { flex: none; }
        .certificate-brand img { display: inline-block; height: calc(16 * var(--u)); max-width: calc(80 * var(--u)); object-fit: contain; }
        .certificate-brand p { font-size: calc(5 * var(--u)); font-weight: 600; line-height: 1.3; letter-spacing: 0.04em; color: var(--tone); overflow-wrap: anywhere; }

        .certificate-text { display: flex; flex: 1; flex-direction: column; justify-content: safe center; gap: calc(7 * var(--u) * var(--fit)); min-height: 0; overflow: hidden; font-size: calc(5 * var(--u) * var(--fit)); line-height: 1.45; text-wrap: balance; }
        .certificate-title, .certificate .reading :is(h1, h2, h3, h4, h5, h6) { font-family: Georgia, Cambria, 'Times New Roman', serif; font-weight: 700; line-height: 1.15; overflow-wrap: anywhere; }
        .certificate-title { font-size: calc(12 * var(--u) * var(--fit)); color: var(--tone); }
        .certificate .reading > * + * { margin-top: calc(3.5 * var(--u) * var(--fit)); }
        .certificate .reading :is(h1, h2) { font-size: calc(13 * var(--u) * var(--fit)); }
        .certificate .reading :is(h3, h4, h5, h6) { font-size: calc(8 * var(--u) * var(--fit)); }
        .certificate .reading :is(a, blockquote) { border: 0; color: inherit; }
        .certificate .reading :is(ul, ol) { width: fit-content; margin-inline: auto; text-align: start; }
        .certificate .reading :is(code, pre) { padding: 0; background: none; }

        .certificate-foot { display: flex; flex: none; align-items: flex-end; justify-content: space-between; gap: calc(8 * var(--u)); text-align: start; font-size: calc(3.6 * var(--u)); line-height: 1.35; overflow-wrap: anywhere; }
        .certificate-signer { width: calc(68 * var(--u)); padding-top: calc(2 * var(--u)); border-top: calc(0.3 * var(--u)) solid #27303a; }
        .certificate-signer strong { display: block; font-size: calc(4.2 * var(--u)); }
        .certificate-check { display: flex; align-items: flex-end; gap: calc(4 * var(--u)); margin-inline-start: auto; text-align: end; font-size: calc(2.7 * var(--u)); color: #4c5763; }
        .certificate-check p { width: calc(48 * var(--u)); }
        .certificate-check strong { display: block; font-size: calc(3.2 * var(--u)); color: #27303a; white-space: nowrap; }
        .certificate-check svg { display: block; flex: none; width: calc(25 * var(--u)); height: calc(25 * var(--u)); }

        .certificate-art { position: absolute; z-index: -1; }
        .certificate-art::before, .certificate-art::after { content: ''; position: absolute; }

        .certificate-frame .certificate-art { inset: calc(9 * var(--u)); border: calc(0.9 * var(--u)) solid var(--tone); box-shadow: inset 0 0 0 calc(1.6 * var(--u)) #fff, inset 0 0 0 calc(1.9 * var(--u)) var(--tone); }
        .certificate-frame .certificate-art::before, .certificate-frame .certificate-art::after { --dot: linear-gradient(var(--fill), var(--fill)); inset: calc(-0.5 * (var(--size) + 0.9) * var(--u)); background: var(--dot) 0 0, var(--dot) 100% 0, var(--dot) 0 100%, var(--dot) 100% 100%; background-size: calc(var(--size) * var(--u)) calc(var(--size) * var(--u)); background-repeat: no-repeat; }
        .certificate-frame .certificate-art::before { --size: 11; --fill: #fff; }
        .certificate-frame .certificate-art::after { --size: 4; --fill: var(--tone); }

        .certificate-ribbon .certificate-art { inset: calc(9 * var(--u)) 0; border-block: calc(0.6 * var(--u)) solid #c08a2b; }
        .certificate-ribbon .certificate-title span { display: inline-block; padding: calc(3.5 * var(--u)) calc(16 * var(--u)); background: var(--tone); color: #fff; clip-path: polygon(0 0, 100% 0, calc(100% - 7 * var(--u)) 50%, 100% 100%, 0 100%, calc(7 * var(--u)) 50%); }

        .certificate-band .certificate-art { inset-block: 0; inset-inline-start: 0; width: calc(32 * var(--u)); background: var(--tone) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 16'%3E%3Cpath d='M0 8a8 8 0 0 1 16 0 8 8 0 0 0 16 0' fill='none' stroke='%23fff' stroke-opacity='.3' stroke-width='1.6'/%3E%3C/svg%3E") 0 0 / calc(16 * var(--u)) calc(8 * var(--u)); }
        .certificate-band .certificate-page { padding-inline: calc(50 * var(--u)) calc(20 * var(--u)); text-align: start; }
        .certificate-band .reading :is(ul, ol) { margin-inline: 0; }
    </style>
@endonce

<article @class(['certificate', "certificate-{$certificate->design}", "certificate-{$certificate->orientation}"])
    x-data x-init="document.fonts.ready.then(() => {
        const text = $el.querySelector('.certificate-text');
        {{-- A long text becomes smaller until it fits. --}}
        for (let fit = 0.97; fit > 0.3 && text.scrollHeight > text.clientHeight + 1; fit -= 0.03) $el.style.setProperty('--fit', fit);
    })">
    <div class="certificate-art" aria-hidden="true"></div>
    <div class="certificate-page">
        <div class="certificate-brand">
            @if ($logo)
                <img src="{{ $logo }}" alt="{{ $site }}">
            @else
                <p>{{ $site }}</p>
            @endif
        </div>

        <div class="certificate-text">
            <p class="certificate-title" role="heading" aria-level="{{ $level }}"><span>{{ $certificate->title }}</span></p>
            <x-markdown :text="Addons\Certificates\Certificates::text($certificate, $issued)" />
            @if ($certificate->shows_grade && $issued->grade_text !== null && ! str_contains($certificate->body, '{grade}'))
                <p>{{ __('Course grade: :grade', ['grade' => $issued->grade_text]) }}</p>
            @endif
        </div>

        <footer class="certificate-foot">
            @if ($certificate->signer_name || $certificate->signer_role)
                <div class="certificate-signer">
                    <strong>{{ $certificate->signer_name }}</strong>
                    {{ $certificate->signer_role }}
                </div>
            @endif
            <div class="certificate-check">
                <p>
                    <strong>{{ $issued->spacedCode() }}</strong>
                    {{ __('Is it real? Scan the picture or look at :address', ['address' => Str::after($check, '://')]) }}
                </p>
                {{ Addons\Certificates\Certificates::qrCode($issued) }}
            </div>
        </footer>
    </div>
</article>
