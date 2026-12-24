<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}">
    <head>
        @include('partials.head', ['title' => __('Certificate').' - '.$issued->course_title])
        <style>
            @page { size: A4 {{ $certificate->orientation === 'portrait' ? 'portrait' : 'landscape' }}; margin: 0; }

            @media print {
                html, body { min-height: 0; margin: 0; padding: 0; background: #fff; }
                main { max-width: none !important; margin: 0 !important; padding: 0 !important; }
                .certificate-shadow { box-shadow: none !important; }
                .certificate-landscape { width: 297mm !important; height: 210mm; }
                .certificate-portrait { width: 210mm !important; height: 297mm; }
            }
        </style>
    </head>
    <body class="antialiased">
        <main @class(['mx-auto p-4', $certificate->orientation === 'portrait' ? 'max-w-3xl' : 'max-w-5xl'])>
            <h1 class="sr-only print:hidden">{{ __('Certificate for :course', ['course' => $issued->course_title]) }}</h1>
            <div class="mb-4 flex flex-wrap items-center gap-3 print:hidden">
                <flux:button variant="primary" icon="printer" onclick="window.print()">{{ __('Print') }}</flux:button>
                <flux:button :href="auth()->id() === $issued->user_id ? route('certificates.mine') : route('certificates.issued', $issued->activity_id)">{{ __('Back') }}</flux:button>
                <p class="text-sm text-muted">{{ __('To keep it as a file, press Print and choose "Save as PDF".') }}</p>
            </div>
            <div class="certificate-shadow shadow-lg">
                @include('certificates::sheet', ['level' => 2])
            </div>
        </main>
        @fluxScripts
    </body>
</html>
