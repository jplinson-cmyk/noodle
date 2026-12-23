<?php

namespace App\Courses;

use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Models\Course;
use App\People\Download;
use App\Support\Csv;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** The course completion report as a spreadsheet file. */
class ExportCompletion
{
    public function __invoke(Course $course): StreamedResponse
    {
        Gate::authorize('viewReports', $course);
        Download::start('course_completion.downloaded', $course, $course);

        $viewer = Auth::user();

        return response()->streamDownload(function () use ($course, $viewer) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\xEF\xBB\xBF"); // Excel reads the file as UTF-8 only with this mark.

            $this->line($out, [__('Name'), __('Email'), ...array_values(CourseCompletion::conditions($course, collect())['labels']), __('Completed on (UTC)')]);

            $course->enrolments()->active()->where('role', CourseRole::Student)->with('user')
                ->whereIn('user_id', GradeBook::studentsFor($course, $viewer)->reorder()->select('users.id'))
                ->chunkById(200, function (Collection $enrolments) use ($out, $course) {
                    $met = CourseCompletion::conditions($course, $enrolments)['met'];

                    foreach ($enrolments as $enrolment) {
                        $this->line($out, [
                            $enrolment->user->name,
                            $enrolment->user->email,
                            ...array_map(fn (bool $done) => $done ? __('Yes') : __('No'), array_values($met[$enrolment->user_id])),
                            (string) $enrolment->completed_at?->format('Y-m-d H:i'),
                        ]);
                    }
                });

            fclose($out);
        }, Str::slug($course->code).'-completion.csv', ['Content-Type' => 'text/csv; charset=UTF-8']);
    }

    /**
     * A quote in front stops a spreadsheet from running a name as a formula.
     *
     * @param  resource  $out
     * @param  list<string>  $cells
     */
    private function line($out, array $cells): void
    {
        fputcsv($out, array_map(fn (string $cell) => Csv::cell($cell), $cells), ',', '"', '');
    }
}
