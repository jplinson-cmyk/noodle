<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Vite;
use Symfony\Component\HttpFoundation\Response;

/** Tells the browser what a page of this site may never do, so a mistake elsewhere does less harm. */
class ProtectPages
{
    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);

        $headers = [
            'X-Content-Type-Options' => 'nosniff',
            // Other sites cannot show Noodle in a frame and trick people into clicking in it.
            'X-Frame-Options' => 'SAMEORIGIN',
            // Addresses of courses and people do not travel to other sites.
            'Referrer-Policy' => 'same-origin',
            'Permissions-Policy' => 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        ];

        if (str_starts_with((string) $response->headers->get('Content-Type', 'text/html'), 'text/html')) {
            // Livewire and Alpine need inline scripts and eval, so this only keeps out scripts from other sites.
            $headers['Content-Security-Policy'] = "base-uri 'self'; object-src 'none'; frame-ancestors 'self'"
                .(Vite::isRunningHot() ? '' : "; script-src 'self' 'unsafe-inline' 'unsafe-eval'; connect-src 'self'; font-src 'self' data:");
        }

        if ($request->isSecure()) {
            $headers['Strict-Transport-Security'] = 'max-age=31536000';
        }

        foreach ($headers as $name => $value) {
            $response->headers->has($name) || $response->headers->set($name, $value);
        }

        return $response;
    }
}
