<?php

namespace Addons\Reminders;

use Addons\Reminders\Models\Rule;
use Addons\Reminders\Models\Sent;
use App\Audit\Audit;
use App\Models\AuditEvent;
use App\Models\Course;
use App\Models\User;
use Carbon\CarbonInterface;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\DB;

/** The daily job. Who gets something is up to Due. */
final class Reminders
{
    /** In UTC, like every task of the server. */
    public const int HOUR = 7;

    public static function send(): void
    {
        // Something wrong in one course goes to the log, and the other courses still get theirs.
        Course::whereIn('id', Rule::where('is_on', true)->select('course_id'))
            ->eachById(function (Course $course): void {
                rescue(fn () => self::course($course));
            });

        // Somebody may be erased while this runs, or while the plugin is off.
        Sent::whereIn('user_id', User::whereNotNull('erased_at')->select('id'))->delete();
    }

    public static function next(): CarbonInterface
    {
        $today = now()->setTime(self::HOUR, 0);

        return $today->isFuture() ? $today : $today->addDay();
    }

    /** @return list<array{course: string, subject: string, sent_at: CarbonInterface}> */
    public static function ownData(User $user): array
    {
        return Sent::where('user_id', $user->id)->with(['rule.course', 'rule.activity'])->orderBy('id')->get()
            ->map(fn (Sent $one) => ['course' => $one->rule->course->title, 'subject' => $one->rule->write($one->rule->subject, $user), 'sent_at' => $one->sent_at])
            ->all();
    }

    /** First the rows and then the messages: when something stops in between, nobody hears twice. */
    private static function course(Course $course): void
    {
        [$rules, $due] = DB::transaction(function () use ($course): array {
            // A second run waits here, and then finds the log line of the first one. That line stays when a teacher deletes a reminder.
            $rules = Rule::where('course_id', $course->id)->where('is_on', true)->lockForUpdate()->get();

            if (AuditEvent::where('course_id', $course->id)->where('name', 'reminders.sent')->where('created_at', '>=', today())->exists()) {
                return [$rules, []];
            }

            $due = array_filter(Due::among($course, $rules), fn (Collection $students) => $students->isNotEmpty());

            foreach ($due as $id => $students) {
                Sent::insert($students->map(fn (User $student) => ['reminders_rule_id' => $id, 'user_id' => $student->id, 'sent_at' => now()])->values()->all());
                Audit::log('reminders.sent', $course, $course, ['rule' => $id, 'subject' => $rules->find($id)->subject, 'number' => $students->count()]);
            }

            return [$rules, $due];
        });

        foreach ($due as $id => $students) {
            $rule = $rules->find($id);

            foreach ($students as $student) {
                // One message that cannot leave must not keep the others in this course from theirs.
                rescue(fn () => $student->notify(new StudyReminder($rule->write($rule->subject, $student), $rule->write($rule->body, $student), $course->id, $rule->activity_id)));
            }
        }
    }
}
