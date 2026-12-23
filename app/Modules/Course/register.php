<?php

use App\Completion\Completion;
use App\Content\SubsectionType;
use App\Enums\CompletionRule;
use App\Models\Grade;
use App\Models\GradeItem;

// "Receive a grade" is met in the gradebook, by whoever or whatever puts the mark there.
Grade::saved(Completion::graded(...));
GradeItem::updated(function (GradeItem $item): void {
    if ($item->wasChanged('is_visible') && $item->activity?->completion_rule === CompletionRule::Graded) {
        $item->grades()->with('user')->get()->each(fn (Grade $grade) => Completion::graded($grade->setRelation('gradeItem', $item)));
    }
});

return [
    'activity_types' => [SubsectionType::class],
    'course_nav' => [
        ['label' => 'Course', 'route' => 'courses.show', 'icon' => 'book-open', 'order' => 10, 'can' => 'view'],
    ],
];
