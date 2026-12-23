<?php

namespace App\Modules\AdminCourses;

use App\Settings\Settings;
use App\Support\Markdown;
use Carbon\CarbonInterface;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Date;
use Symfony\Component\HttpFoundation\Response;

/** Closes the site to everyone but administrators. Logging in stays open, or no administrator could get back in. */
final class Maintenance
{
    private const array OPEN = ['login', 'login.*', 'logout', 'password.*', 'two-factor.*', 'passkey.*'];

    public function handle(Request $request, Closure $next): Response
    {
        if (! self::closed() || $request->user()?->isAdmin() || $request->routeIs(...self::OPEN)) {
            return $next($request);
        }

        abort_if($request->expectsJson(), 503, __('The site is closed for maintenance.'));

        return response()->view('livewire.admin.server.closed', [
            'message' => Markdown::render(Settings::get('maintenance_message') ?? __('The site is being updated. Please come back soon.')),
        ], 503)->header('Retry-After', '600');
    }

    /** With an announced start, maintenance mode only begins at that time. */
    public static function closed(): bool
    {
        return Settings::get('maintenance_mode') && self::announced() === null;
    }

    /** The announced start while it is still to come. With the mode off the site never closes, so there is nothing to announce. */
    public static function announced(): ?CarbonInterface
    {
        $at = Settings::get('maintenance_mode') ? Settings::get('maintenance_announce_at') : null;
        $at = $at === null ? null : Date::parse($at);

        return $at?->isFuture() ? $at : null;
    }
}
