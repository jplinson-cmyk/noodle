<?php

namespace App\Personal;

use App\Settings\Settings;
use App\Support\Text;
use Carbon\CarbonImmutable;
use Carbon\CarbonInterface;
use DateInterval;
use Illuminate\Support\Collection;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Throwable;

/** Writes and reads iCalendar (.ics) text. */
final class Ical
{
    private const MAX_EVENTS = 1000;

    private const MAX_REPEATS = 200;

    /** Days looked at for one file, about two seconds. A calendar with 1000 events stays below it. */
    private const MAX_WORK = 60000;

    /** @param  Collection<int, array<string, mixed>>  $entries  from App\Livewire\Calendar\Entries */
    public static function write(Collection $entries): string
    {
        $host = parse_url(config('app.url'), PHP_URL_HOST) ?: 'localhost';
        $time = fn (CarbonInterface $at) => $at->copy()->utc()->format('Ymd\THis\Z');
        $lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//'.self::escape(Settings::get('site_name')).'//Calendar//EN', 'METHOD:PUBLISH'];

        foreach ($entries as $entry) {
            $event = $entry['event'];
            array_push($lines, ...array_filter([
                'BEGIN:VEVENT',
                "UID:{$entry['key']}@{$host}",
                'DTSTAMP:'.$time(now()),
                'DTSTART:'.$time($entry['at']),
                $event?->ends_at ? 'DTEND:'.$time($event->ends_at) : null,
                'SUMMARY:'.self::escape(($entry['label'] ? $entry['label'].': ' : '').$entry['title']),
                $event?->description ? 'DESCRIPTION:'.self::escape($event->description) : null,
                $event?->location ? 'LOCATION:'.self::escape($event->location) : null,
                $entry['course'] ? 'CATEGORIES:'.self::escape($entry['course']->title) : null,
                $entry['url'] ? 'URL:'.$entry['url'] : null,
                'END:VEVENT',
            ]));
        }

        return implode("\r\n", array_map(self::fold(...), [...$lines, 'END:VCALENDAR']))."\r\n";
    }

    /**
     * shortcut: BYDAY, BYMONTHDAY and BYSETPOS are followed; BYMONTH, BYWEEKNO, BYYEARDAY and RDATE are not, so a yearly rule stays in the month of its first event. Add them when somebody imports a calendar that uses them.
     *
     * @return list<array{uid: ?string, title: string, description: ?string, location: ?string, starts_at: CarbonImmutable, ends_at: ?CarbonImmutable}>
     *
     * @throws ValidationException when the text is not a calendar
     */
    public static function parse(string $text, string $zone): array
    {
        $text = Text::clean($text);

        if (! str_contains($text, 'BEGIN:VCALENDAR')) {
            throw ValidationException::withMessages(['source' => __('This is not a calendar file.')]);
        }

        $events = [];
        $work = 0;

        // A line that starts with a space continues the one before.
        foreach (preg_split('/\r\n|\n|\r/', preg_replace('/(\r\n|\n|\r)[ \t]/', '', $text)) as $line) {
            if ($line === 'BEGIN:VEVENT') {
                $event = ['EXDATE' => []];
            } elseif ($line === 'END:VEVENT' && isset($event)) {
                array_push($events, ...self::occurrences($event, $zone, $work));
                unset($event);
            } elseif (isset($event) && preg_match('/^([A-Z-]+)((?:;[^:;"]+(?:"[^"]*")?)*):(.*)$/s', $line, $part)) {
                $part[1] === 'EXDATE' ? $event['EXDATE'][] = [$part[2], $part[3]] : $event[$part[1]] ??= [$part[2], $part[3]];
            }

            if (count($events) > self::MAX_EVENTS || $work > self::MAX_WORK) {
                throw ValidationException::withMessages(['source' => __('This calendar has more than :count events.', ['count' => self::MAX_EVENTS])]);
            }
        }

        return $events;
    }

    /** @return list<array<string, mixed>> */
    private static function occurrences(array $event, string $zone, int &$work): array
    {
        // Reading an event takes about as long as twenty days, and a skipped date as long as two.
        $work += 20 + 2 * array_sum(array_map(fn (array $date) => substr_count($date[1], ',') + 1, $event['EXDATE']));

        if ($work > self::MAX_WORK) {
            return []; // parse() refuses the file
        }

        try {
            $start = self::time($event['DTSTART'] ?? null, $zone);
            $end = isset($event['DTEND']) ? self::time($event['DTEND'], $zone)
                : (isset($event['DURATION']) ? $start?->add(new DateInterval($event['DURATION'][1])) : null);
        } catch (Throwable) {
            return []; // One broken event must not lose the others.
        }

        if ($start === null || $start->year < 1970 || $start->year > 2100 || $end?->year > 9999) {
            return [];
        }

        $length = $end && $end > $start ? $start->diffInSeconds($end) : null;
        $except = collect($event['EXDATE'])->flatMap(fn (array $date) => array_map(
            fn (string $one) => rescue(fn () => self::time([$date[0], $one], $zone)?->timestamp, report: false),
            explode(',', $date[1]),
        ))->filter()->flip();

        // Once for all repeats: a description may be as long as the file.
        $facts = [
            'uid' => isset($event['UID']) ? Str::limit($event['UID'][1], 250, '') : null,
            'title' => Str::limit(self::unescape($event['SUMMARY'][1] ?? '') ?: __('Untitled event'), 200, ''),
            'description' => Str::limit(self::unescape($event['DESCRIPTION'][1] ?? ''), 5000, '') ?: null,
            'location' => Str::limit(self::unescape($event['LOCATION'][1] ?? ''), 200, '') ?: null,
        ];

        return collect(self::repeats($start, $event['RRULE'][1] ?? null, self::zone($event['DTSTART'], $zone), $work))
            ->reject(fn (CarbonImmutable $at) => $except->has($at->timestamp))
            ->map(fn (CarbonImmutable $at) => [
                ...$facts,
                'starts_at' => $at,
                'ends_at' => $length ? $at->addSeconds((int) $length) : null,
            ])
            ->values()
            ->all();
    }

    /** @return list<CarbonImmutable> up to a year ahead */
    private static function repeats(CarbonImmutable $start, ?string $rule, string $zone, int &$work): array
    {
        // A real rule is far shorter. The lists in it are read again for every day.
        parse_str(strtr(substr((string) $rule, 0, 500), ';', '&'), $rule);
        $unit = ['DAILY' => 'day', 'WEEKLY' => 'week', 'MONTHLY' => 'month', 'YEARLY' => 'year'][$rule['FREQ'] ?? ''] ?? null;

        if ($unit === null) {
            return [$start];
        }

        $step = max(1, (int) ($rule['INTERVAL'] ?? 1));
        $count = isset($rule['COUNT']) ? min((int) $rule['COUNT'], self::MAX_REPEATS * 50) : null;
        $until = isset($rule['UNTIL']) ? rescue(fn () => self::time(['', $rule['UNTIL']], $zone), report: false) : null;
        $last = $until ? $until->min(now()->addYear()) : CarbonImmutable::parse(now()->addYear());
        $dates = [];
        $seen = 0;

        // On the event's own clock, so nine o'clock stays nine o'clock when the clocks change, and Monday stays Monday.
        $local = $start->setTimezone($zone);
        $first = match ($unit) {
            'day' => $local->startOfDay(),
            'week' => $local->startOfWeek(CarbonInterface::MONDAY),
            default => $local->startOfMonth(),
        };

        // Dates of more than a year ago are not kept, so begin there, unless they have to be counted.
        $number = $count === null ? max(0, intdiv((int) $first->diffInUnit($unit, now()->subYear()->subDay()), $step)) : 0;

        for (; $work <= self::MAX_WORK && ($from = $first->add($unit, $number * $step)) <= $last; $number++) {
            foreach (self::days($from, $unit, $rule, $local, $work) as $day) {
                $at = $day->setTimeFrom($local)->utc();

                if ($at < $start) {
                    continue;
                }

                if ($at > $last || $seen === $count || count($dates) >= self::MAX_REPEATS) {
                    return $dates;
                }

                $seen++;

                if ($at > now()->subYear()) {
                    $dates[] = $at;
                }
            }
        }

        return $dates;
    }

    /**
     * The days of one day, week or month that a repeat rule names. Without names: the same day as the first event.
     *
     * @param  array<string, string>  $rule
     * @return Collection<int, CarbonImmutable>
     */
    private static function days(CarbonImmutable $from, string $unit, array $rule, CarbonImmutable $first, int &$work): Collection
    {
        $list = fn (string $key) => array_filter(explode(',', $rule[$key] ?? ''), fn (string $one) => $one !== '');
        [$weekdays, $dates, $places] = [$list('BYDAY'), array_map(intval(...), $list('BYMONTHDAY')), array_map(intval(...), $list('BYSETPOS'))];
        $length = ['day' => 1, 'week' => 7][$unit] ?? $from->daysInMonth;
        $work += $length + 1;

        $days = collect(range(0, $length - 1))
            ->map(fn (int $number) => $from->addDays($number))
            ->filter(function (CarbonImmutable $day) use ($unit, $weekdays, $dates, $first) {
                if ($weekdays === [] && $dates === []) {
                    return match ($unit) {
                        'day' => true, 'week' => $day->dayOfWeek === $first->dayOfWeek, default => $day->day === $first->day,
                    };
                }

                // MO is every Monday, 2MO the second and -1MO the last one of the month.
                $name = strtoupper(substr($day->format('D'), 0, 2));
                $names = [$name, (int) ceil($day->day / 7).$name, '+'.(int) ceil($day->day / 7).$name, -(int) ceil(($day->daysInMonth - $day->day + 1) / 7).$name];

                return ($weekdays === [] || array_intersect($names, $weekdays) !== [])
                    && ($dates === [] || array_intersect([$day->day, $day->day - $day->daysInMonth - 1], $dates) !== []);
            })
            ->values();

        return $places === [] ? $days : $days->filter(fn (CarbonImmutable $day, int $at) => array_intersect([$at + 1, $at - $days->count()], $places) !== []);
    }

    /** @param  array{string, string}|null  $property  its parameters and value */
    private static function time(?array $property, string $zone): ?CarbonImmutable
    {
        if ($property === null || ! preg_match('/^\d{8}(T\d{6}Z?)?$/', trim($property[1]))) {
            return null;
        }

        return CarbonImmutable::parse(trim($property[1]), self::zone($property, $zone))->utc();
    }

    /** @param  array{string, string}  $property  its parameters and value */
    private static function zone(array $property, string $default): string
    {
        return match (true) {
            str_ends_with(trim($property[1]), 'Z') => 'UTC',
            preg_match('/;TZID="?([^";:]+)/', $property[0], $named) && in_array($named[1], timezone_identifiers_list(), true) => $named[1],
            default => $default,
        };
    }

    private static function escape(string $text): string
    {
        return str_replace(['\\', ';', ',', "\r\n", "\n", "\r"], ['\\\\', '\;', '\,', '\n', '\n', ''], $text);
    }

    private static function unescape(string $text): string
    {
        return trim(preg_replace_callback('/\\\\(.)/', fn (array $part) => strtolower($part[1]) === 'n' ? "\n" : $part[1], $text));
    }

    /** Lines are at most 75 bytes; the rest goes on lines that start with a space. */
    private static function fold(string $line): string
    {
        $parts = [];

        while (strlen($line) > 73) {
            $parts[] = $part = mb_strcut($line, 0, 73);
            $line = substr($line, strlen($part));
        }

        return implode("\r\n ", [...$parts, $line]);
    }
}
