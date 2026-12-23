<?php

namespace Tests\Feature\Activities;

use App\Models\Activity;
use App\Models\AuditEvent;
use App\Models\GradeItem;
use App\Models\Section;
use Database\Seeders\DemoSeeder;
use Illuminate\Support\Facades\Notification;

/** Only this module's part of the demo course; DemoSeederTest runs all of it. */
class DemoTest extends ActivitiesTestCase
{
    public function test_the_demo_survey_glossary_and_lesson_open(): void
    {
        Notification::fake();
        $this->course->update(['code' => 'AST-101']);
        foreach (['Practise', 'Talk'] as $position => $title) {
            Section::factory()->for($this->course)->create(['title' => $title, 'position' => $position + 1]);
        }
        $students = collect([$this->student, $this->member(), $this->member()]);
        $teacher = $this->teacher;

        (function () use ($students, $teacher) {
            $this->students = $students;
            $this->teacher = $teacher;
            $this->surveyWordsAndLesson();
        })->call(new DemoSeeder);

        $open = fn (string $type) => $this->get(route('activities.show', Activity::firstWhere('type', $type)))->assertOk();
        $this->actingAs($this->student);
        $open('feedback')->assertSee('You have answered these questions.');
        $open('glossary')->assertSee(['Ecliptic', 'Terminator', 'Waiting for approval']);
        $open('lesson')->assertSee('Start the lesson');
        $lesson = Activity::firstWhere('type', 'lesson')->lesson;
        $this->assertSame((string) $lesson->pages[2]->id, $lesson->pages[0]->answers[1]['jump']);

        Notification::assertNothingSent();
        $this->assertSame([0, 0], [AuditEvent::where('name', '!=', 'activity.viewed')->count(), GradeItem::count()]);
    }
}
