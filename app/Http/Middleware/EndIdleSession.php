<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Ends the session of somebody who did nothing for the time in the settings. Laravel counts every request as activity, and
 * an open page asks for news by itself. Runs before the person is looked up, so it works like a session that ran out.
 */
class EndIdleSession
{
    public function handle(Request $request, Closure $next): Response
    {
        $session = $request->session();
        $last = $session->get('active_at');

        if ($last !== null && $last < now()->subMinutes((int) config('session.lifetime'))->timestamp) {
            $session->invalidate();
            $session->regenerateToken();
            $last = null;
        }

        // partials/head.blade.php sends the header when somebody typed or clicked since the last request.
        if ($last === null || $request->hasHeader('X-Noodle-Active') || ! $this->onlyPolls($request)) {
            self::active();
        }

        return $next($request);
    }

    public static function active(): void
    {
        session(['active_at' => now()->timestamp]);
    }

    /** Livewire marks every call that wire:poll makes. */
    private function onlyPolls(Request $request): bool
    {
        $types = (array) data_get($request->input('components'), '*.calls.*.metadata.type');

        return $request->hasHeader('X-Livewire') && array_unique($types, SORT_REGULAR) === ['poll'];
    }
}
