<?php

namespace Addons\Studytime\Livewire;

use Addons\Studytime\StudyTime;
use App\Enums\CourseRole;
use App\Livewire\Reports\Report;
use App\Models\Enrolment;
use App\People\Download;
use Illuminate\Contracts\View\View;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Every student of a course by name. There is no sorting by time on purpose: this is no ranking. */
class CourseReport extends Report
{
    protected const TITLE = 'Study time';

    /** Everyone in the chosen group, not only this page. */
    public function download(string $format): StreamedResponse
    {
        abort_unless(in_array($format, ['csv', 'xlsx'], true), 422);
        Download::start('studytime.report.downloaded', $this->course, $this->course);

        $students = $this->people(CourseRole::Student)->get();
        $minutes = StudyTime::inCourse($this->course, $students->pluck('user_id'));

        return Download::table($format, $this->course->code.' study time', [
            __('Name'), __('Email'), __('Estimated minutes, last four weeks'), __('Estimated minutes, in total'),
        ], $students->map(fn (Enrolment $student) => [
            $student->user->name, $student->user->email,
            (int) ($minutes[$student->user_id]->lately ?? 0), (int) ($minutes[$student->user_id]->total ?? 0),
        ]));
    }

    public function render(): View
    {
        $students = $this->people(CourseRole::Student)->paginate(self::PER_PAGE);

        return $this->page('studytime::livewire.course-report', [
            'students' => $students,
            'minutes' => StudyTime::inCourse($this->course, $students->pluck('user_id')),
        ]);
    }
}
