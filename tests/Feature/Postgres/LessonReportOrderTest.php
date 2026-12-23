<?php

namespace Tests\Feature\Postgres;

use App\Lesson\Pages;
use App\Livewire\Lesson\Reports;
use App\Models\LessonAttempt;
use Livewire\Livewire;
use Tests\Feature\Activities\ActivitiesTestCase;

/** PostgreSQL promises no order unless the query asks for one. */
class LessonReportOrderTest extends ActivitiesTestCase
{
    public function test_answers_given_equally_often_stay_in_the_order_they_came_in(): void
    {
        $activity = $this->activity('lesson');
        $page = Pages::add($activity->lesson, null, ['type' => 'short_answer', 'title' => 'Name a reef fish', 'body' => 'Text', 'answers' => Pages::blank('short_answer')]);
        $answers = array_map(fn (int $number) => "Answer {$number}.", range(1, 10));

        foreach ($answers as $text) {
            LessonAttempt::create(['activity_id' => $activity->id, 'user_id' => $this->member()->id, 'number' => 1, 'started_at' => now()])
                ->answers()->create(['lesson_page_id' => $page->id, 'response' => ['texts' => [$text]], 'is_correct' => false, 'points' => 0, 'max_points' => 1]);
        }

        Livewire::actingAs($this->teacher)->test(Reports::class, ['activity' => $activity->fresh()])
            ->set('report', 'questions')->assertSeeInOrder($answers);
    }
}
