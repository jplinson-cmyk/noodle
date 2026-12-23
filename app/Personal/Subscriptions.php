<?php

namespace App\Personal;

use App\Models\CalendarEvent;
use App\Models\CalendarSubscription;
use App\Models\User;
use App\Settings\Settings;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Http;
use Illuminate\Validation\ValidationException;
use Throwable;

/** Calendars brought in from elsewhere. The only writer of imported events. Callers authorise first. */
final class Subscriptions
{
    private const MAX_BYTES = 2 * 1024 * 1024;

    /** @param  array<string, mixed>  $values  name, type, course_id, url and interval_minutes */
    public static function add(User $user, array $values, ?string $text = null): CalendarSubscription
    {
        $zone = $user->timezone ?? Settings::get('timezone');
        $events = Ical::parse($text ?? self::fetch($values['url']), $zone);

        return DB::transaction(function () use ($user, $values, $events) {
            $subscription = CalendarSubscription::create([...$values, 'user_id' => $user->id]);
            self::replace($subscription, $events);

            return $subscription;
        });
    }

    /** @throws ValidationException when the address does not answer with a calendar; the old events stay */
    public static function refresh(CalendarSubscription $subscription): void
    {
        $owner = User::find($subscription->user_id);
        self::replace($subscription, Ical::parse(self::fetch($subscription->url), $owner->timezone ?? Settings::get('timezone')));
    }

    /** Runs on a schedule. */
    public static function refreshDue(): void
    {
        CalendarSubscription::whereNotNull('url')->where('interval_minutes', '>', 0)->with('course')->get()
            ->filter(fn (CalendarSubscription $one) => $one->last_synced_at === null || $one->last_synced_at->addMinutes($one->interval_minutes)->isPast())
            ->each(function (CalendarSubscription $one) {
                $owner = User::find($one->user_id);

                // Someone who left the course staff no longer feeds its calendar.
                if ($owner->suspended_at || Gate::forUser($owner)->denies('create', [CalendarEvent::class, $one->type, $one->course])) {
                    self::remove($one);

                    return;
                }

                try {
                    self::refresh($one);
                } catch (Throwable) {
                    // Try again after the next interval instead of every run.
                    $one->update(['last_synced_at' => now()]);
                }
            });
    }

    public static function remove(CalendarSubscription $subscription): void
    {
        DB::transaction(function () use ($subscription) {
            $subscription->events()->delete();
            $subscription->delete();
        });
    }

    /** @param  list<array<string, mixed>>  $events */
    private static function replace(CalendarSubscription $subscription, array $events): void
    {
        DB::transaction(function () use ($subscription, $events) {
            $subscription->events()->delete();

            foreach (array_chunk($events, 100) as $some) {
                CalendarEvent::insert(array_map(fn (array $event) => [
                    ...$event,
                    'type' => $subscription->type,
                    'user_id' => $subscription->user_id,
                    'course_id' => $subscription->course_id,
                    'subscription_id' => $subscription->id,
                    'created_at' => now(),
                    'updated_at' => now(),
                ], $some));
            }

            $subscription->update(['last_synced_at' => now()]);
        });
    }

    /**
     * People type this address, so the server must not be tricked into reading its own network: only public addresses,
     * no redirects, and the connection goes to the very address that was checked.
     */
    private static function fetch(string $url): string
    {
        $refuse = fn (string $why) => throw ValidationException::withMessages(['source' => $why]);
        $url = preg_replace('/^webcals?:/i', 'https:', trim($url));
        $scheme = strtolower((string) parse_url($url, PHP_URL_SCHEME));
        $host = (string) parse_url($url, PHP_URL_HOST);
        $port = parse_url($url, PHP_URL_PORT) ?? ($scheme === 'https' ? 443 : 80);

        if (! in_array($scheme, ['http', 'https'], true) || $host === '' || ! in_array($port, [80, 443], true) || parse_url($url, PHP_URL_USER) !== null) {
            $refuse(__('Use a web address that starts with https://'));
        }

        // curl turns any other spelling (%61, ä) into a new name and looks that up by itself, past the check below.
        if (preg_match('/^[\w.-]+$/D', $host) !== 1) {
            $refuse(__('This address could not be reached.'));
        }

        $ip = filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) ? $host : (gethostbynamel($host) ?: [null])[0];

        if (! filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4 | FILTER_FLAG_GLOBAL_RANGE)) {
            $refuse(__('This address could not be reached.'));
        }

        try {
            // Not unpacked: the limit counts what arrives, and two packed megabytes can hold gigabytes. So ask for it unpacked.
            $response = Http::withHeader('Accept-Encoding', 'identity')->timeout(10)->connectTimeout(5)->withoutRedirecting()->withOptions([
                'decode_content' => false,
                'progress' => fn ($total, $received) => max($total, $received) > self::MAX_BYTES,
                'curl' => [CURLOPT_RESOLVE => ["{$host}:{$port}:{$ip}"]],
            ])->get($url);
        } catch (Throwable) {
            $refuse(__('This address could not be reached.'));
        }

        if (! $response->successful() || strlen($response->body()) > self::MAX_BYTES) {
            $refuse(__('This address did not answer with a calendar.'));
        }

        return $response->body();
    }
}
