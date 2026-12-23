<?php

namespace App\Audit;

use App\Models\Activity;
use App\Models\AuditEvent;
use App\Models\User;
use App\People\CourseLog;
use App\Support\Csv;
use App\Support\LocalTime;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Reading the log: the Logs page and its CSV file use the same filters. */
final class Events
{
    /** Filters come from the address: person, course, event, from and to, dates in the reader's own time zone. */
    public const FILTERS = ['person', 'course', 'event', 'from', 'to'];

    /** Data that holds the numbers of people. The logs show their names as the affected people. */
    public const PEOPLE = ['student_id', 'user_id', 'reviewer_id', 'people'];

    /**
     * @param  array<string, mixed>  $filters
     * @return Builder<AuditEvent>
     */
    public static function matching(array $filters): Builder
    {
        $text = fn (string $key) => is_string($filters[$key] ?? null) ? trim($filters[$key]) : '';
        $day = fn (string $key) => preg_match('/^\d{4}-\d{2}-\d{2}$/D', $text($key)) && strtotime($text($key)) ? LocalTime::toUtc($text($key)) : null;
        $like = fn (string $key) => '%'.$text($key).'%';

        return AuditEvent::query()
            ->with(['user:id,name', 'course:id,title,code'])
            ->when($text('event') !== '', fn ($q) => $q->where('name', $text('event')))
            ->when($text('person') !== '', function (Builder $q) use ($like): void {
                $people = User::whereLike('name', $like('person'))->orWhereLike('email', $like('person'))->select('id');
                // What they did and what happened to their account: a failed log in has nobody as the one who did it.
                // Marks are left out, because finding hidden work by name would tell whose it is.
                $q->where(fn (Builder $q) => $q->whereIn('user_id', $people)
                    ->orWhere(fn (Builder $q) => $q->where('subject_type', (new User)->getMorphClass())->whereIn('subject_id', $people)));
            })
            ->when($text('course') !== '', fn ($q) => $q->whereHas('course',
                fn ($q) => $q->where(fn ($q) => $q->whereLike('title', $like('course'))->orWhereLike('code', $like('course')))))
            ->when($day('from'), fn ($q, $from) => $q->where('created_at', '>=', $from))
            ->when($day('to'), fn ($q, $to) => $q->where('created_at', '<', $to->addDay()));
    }

    public static function name(string $event): string
    {
        return Str::ucfirst(str_replace(['.', '_'], ' ', $event));
    }

    /** What it happened to. $activity is where that thing belongs, see CourseLog::about(). */
    public static function subject(AuditEvent $event, ?Activity $activity = null): ?string
    {
        if (in_array($event->subject_type, [null, 'user'], true)) {
            return null; // a person is the affected person
        }

        $title = $event->subject->title ?? $event->subject->name ?? $activity?->title;

        return Str::headline($event->subject_type).($title === null ? ' #'.$event->subject_id : ': '.$title);
    }

    /** @return list<string> "Title: old value" lines */
    public static function details(AuditEvent $event): array
    {
        $lines = [];

        foreach ($event->data ?? [] as $key => $value) {
            // The log of a backup says with "people" whether they were in it.
            if (in_array($key, self::PEOPLE, true) && ! is_bool($value)) {
                continue;
            }

            $lines[] = Str::headline((string) $key).': '.match (true) {
                is_bool($value) => $value ? __('yes') : __('no'),
                $value === null => __('empty'),
                is_scalar($value) => $value,
                default => json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            };
        }

        return $lines;
    }

    /** Route admin.audit.export. */
    public static function export(Request $request): StreamedResponse
    {
        Gate::authorize('view-audit-log');

        $events = self::matching($request->only(self::FILTERS));
        Audit::log('logs.downloaded');

        return response()->streamDownload(function () use ($events) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\xEF\xBB\xBF"); // Excel reads the file as UTF-8 only with this mark.
            self::line($out, [__('Time (UTC)'), __('Who'), __('Affected people'), __('Event'), __('Record'), __('Course'), __('Details'), __('IP address')]);

            $events->chunkByIdDesc(500, function (Collection $events) use ($out): void {
                $about = CourseLog::about($events);

                foreach ($events as $event) {
                    self::line($out, [
                        $event->created_at->format('Y-m-d H:i:s'),
                        $event->user->name ?? __('System'),
                        $about[$event->id]['affected'],
                        self::name($event->name),
                        self::subject($event, $about[$event->id]['activity']),
                        $event->course?->title,
                        implode('; ', self::details($event)),
                        $event->ip_address,
                    ]);
                }
            });

            fclose($out);
        }, 'logs-'.now()->format('Y-m-d').'.csv', ['Content-Type' => 'text/csv; charset=UTF-8']);
    }

    /**
     * A quote in front stops a spreadsheet from running typed text as a formula.
     *
     * @param  resource  $out
     * @param  list<?string>  $cells
     */
    private static function line($out, array $cells): void
    {
        fputcsv($out, array_map(
            fn (?string $cell) => Csv::cell((string) $cell),
            $cells,
        ), ',', '"', '');
    }
}
