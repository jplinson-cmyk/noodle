<?php

namespace Addons\Certificates;

use Addons\Certificates\Models\Certificate;
use Addons\Certificates\Models\Issued;
use App\Audit\Audit;
use App\Completion\Completion;
use App\Enums\Availability;
use App\Enums\CompletionRule;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\User;
use BaconQrCode\Renderer\Image\SvgImageBackEnd;
use BaconQrCode\Renderer\ImageRenderer;
use BaconQrCode\Renderer\RendererStyle\RendererStyle;
use BaconQrCode\Writer;
use Illuminate\Support\HtmlString;
use Illuminate\Support\Str;

/** The only writer of certificates people received. Callers authorise first. */
final class Certificates
{
    /** Without letters and digits that look like another one. */
    private const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

    /** Somebody who has one already gets the same one back, so two clicks or two events never make two. */
    public static function issue(Activity $activity, User $student): Issued
    {
        $issued = Issued::firstOrCreate(['activity_id' => $activity->id, 'user_id' => $student->id], fn () => [
            'code' => implode('', array_map(fn () => self::LETTERS[random_int(0, strlen(self::LETTERS) - 1)], range(1, 16))),
            'student_name' => $student->name,
            'course_title' => $activity->course->title,
            'grade_text' => Certificate::of($activity)->shows_grade ? self::grade($activity->course, $student) : null,
            'issued_at' => now(),
        ]);

        if ($issued->wasRecentlyCreated) {
            Completion::record($activity, $student, 'submitted');
        }

        return $issued;
    }

    /** Called when a student has finished the whole course. */
    public static function issueFor(Enrolment $enrolment): void
    {
        $activities = Activity::where('course_id', $enrolment->course_id)
            ->whereIn('id', Certificate::where('waits_for', 'course')->select('activity_id'))
            ->visibleToStudents()->get();

        foreach ($activities as $activity) {
            // The course may have ended in the meantime, as when the last mark comes late. An activity that closed gives nothing.
            $open = in_array($activity->availability($enrolment->user), [Availability::Open, Availability::Closed], true)
                && ! $activity->closes_at?->isPast();

            if ($open && ($issued = self::issue($activity, $enrolment->user))->wasRecentlyCreated) {
                $enrolment->user->notify(new CertificateReady($issued->course_title, route('certificates.print', $issued), $enrolment->course_id));
            }
        }
    }

    /** Whether this student did what the certificate waits for. That the activity is open is up to its policy. */
    public static function earned(Activity $activity, User $student): bool
    {
        return Certificate::of($activity)->waits_for !== 'course'
            || $activity->course->enrolments()->where('user_id', $student->id)->whereNotNull('completed_at')->exists();
    }

    public static function withdraw(Issued $issued, User $by): void
    {
        $issued->update(['withdrawn_at' => now(), 'withdrawn_by' => $by->id]);

        // Under another rule being done has nothing to do with the certificate.
        if ($issued->activity->completion_rule === CompletionRule::Submitted) {
            Completion::forget($issued->activity, $issued->user);
        }

        Audit::log('certificates.withdrawn', $issued->activity, $issued->activity->course, ['people' => [$issued->user_id]]);
    }

    public static function giveBack(Issued $issued): void
    {
        $issued->update(['withdrawn_at' => null, 'withdrawn_by' => null]);
        Completion::record($issued->activity, $issued->user, 'submitted');
        Audit::log('certificates.given_back', $issued->activity, $issued->activity->course, ['people' => [$issued->user_id]]);
    }

    /** The code can still be checked afterwards, without a name. */
    public static function erase(User $user): void
    {
        Issued::where('user_id', $user->id)->update(['student_name' => null, 'grade_text' => null]);
    }

    /** @return list<array<string, mixed>> for "Download my data" */
    public static function ownData(User $user): array
    {
        return Issued::where('user_id', $user->id)->orderBy('id')->get()->map(fn (Issued $issued) => [
            'course' => $issued->course_title,
            'date' => $issued->issued_at->toIso8601String(),
            'code' => $issued->code,
            'withdrawn' => $issued->withdrawn_at !== null,
        ])->all();
    }

    /** What staff see before anybody has one: the same sheet, with their own name. */
    public static function example(Activity $activity, User $viewer): Issued
    {
        return new Issued([
            'code' => str_repeat('EXAM', 4), 'student_name' => $viewer->name, 'course_title' => $activity->course->title,
            'grade_text' => GradeBook::percent(87.5), 'issued_at' => now(),
        ]);
    }

    /** The text of the teacher as Markdown, with the words in it filled in. */
    public static function text(Certificate $certificate, Issued $issued): string
    {
        return strtr($certificate->body, array_map(
            // Every sign that means something in Markdown or html gets a backslash, so a name is printed letter for letter.
            fn (string $value) => preg_replace('~[!-/:-@\[-`{-\~]~', '\\\\$0', Str::squish($value)),
            ['{name}' => (string) $issued->student_name, '{course}' => $issued->course_title, '{date}' => $issued->day(), '{grade}' => $issued->grade_text ?? '–'],
        ));
    }

    /** The picture with the address of the check page. */
    public static function qrCode(Issued $issued): HtmlString
    {
        $svg = (new Writer(new ImageRenderer(new RendererStyle(192, 0), new SvgImageBackEnd)))->writeString(route('certificates.check', $issued->code));

        return new HtmlString(Str::after($svg, "\n")); // without the line that says it is xml
    }

    /** Only from marks the student can see, and nothing while the course keeps its totals back. */
    private static function grade(Course $course, User $student): ?string
    {
        $percent = GradeBook::showsTotals($course, $student) ? GradeBook::total($course, $student, releasedOnly: true)['percent'] : null;

        return $percent === null ? null : GradeBook::percent($percent);
    }
}
