<?php

namespace Tests\Feature\Teamwork;

use App\Activities\ActivityTypes;
use App\Enums\WorkshopPhase;
use App\Models\Activity;
use App\Models\User;
use App\Models\Workshop;
use App\Models\WorkshopAssessment;
use App\Models\WorkshopSubmission;
use App\Workshop\Allocation;
use App\Workshop\Grading;
use App\Workshop\Phases;
use App\Workshop\Submissions;
use App\Workshop\WorkshopType;

abstract class WorkshopTestCase extends TeamworkTestCase
{
    protected Activity $activity;

    /** @param  array<string, mixed>  $settings */
    protected function workshop(array $settings = [], array $values = [], bool $criteria = true): Workshop
    {
        $this->activity = Activity::factory()->for($this->course)->create(['type' => 'workshop', 'title' => 'Essay swap'] + $values);
        ActivityTypes::get('workshop')->save($this->activity, $settings + (new WorkshopType)->defaults());
        $this->activity = $this->activity->fresh();

        if ($criteria) {
            $this->activity->workshop->criteria()->createMany([
                ['description' => 'Clear structure', 'position' => 0],
                ['description' => 'Good sources', 'position' => 1],
            ]);
        }

        return $this->activity->workshop;
    }

    protected function phase(WorkshopPhase $phase): void
    {
        Phases::change($this->fresh(), $phase);
    }

    protected function fresh(): Workshop
    {
        $this->activity = $this->activity->fresh();

        return $this->activity->workshop;
    }

    protected function submit(User $user, string $title = 'My essay'): WorkshopSubmission
    {
        return Submissions::save($this->activity->fresh(), $user, ['title' => $title, 'body' => "Text of $title"], [], []);
    }

    /** @param  list<float|int>  $points  one for each criterion */
    protected function assess(WorkshopSubmission $submission, User $by, array $points, bool $allocate = true): WorkshopAssessment
    {
        if ($allocate) {
            Allocation::add($submission, $by);
        }

        $submission = $submission->fresh();

        return Grading::assess($submission, $by, $submission->workshop->criteria->values()
            ->mapWithKeys(fn ($criterion, int $at) => [$criterion->id => ['points' => (float) $points[$at], 'level' => null, 'comment' => null]])->all(), null);
    }
}
