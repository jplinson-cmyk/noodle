<?php

namespace App\Providers;

use App\Models;
use Illuminate\Database\Eloquent\Relations\Relation;
use Illuminate\Support\ServiceProvider;

class MorphMapServiceProvider extends ServiceProvider
{
    /** Short names, so class names never enter the database. Files, audit subjects and notifications use them. */
    public function boot(): void
    {
        Relation::enforceMorphMap([
            'user' => Models\User::class,
            'cohort' => Models\Cohort::class,
            'profile_field' => Models\ProfileField::class,
            'policy' => Models\SitePolicy::class,
            'data_request' => Models\DataRequest::class,
            'category' => Models\Category::class,
            'course' => Models\Course::class,
            'enrolment' => Models\Enrolment::class,
            'enrolment_method' => Models\EnrolmentMethod::class,
            'group' => Models\Group::class,
            'grouping' => Models\Grouping::class,
            'section' => Models\Section::class,
            'activity' => Models\Activity::class,
            'submission' => Models\Submission::class,
            'question' => Models\Question::class,
            'quiz_attempt' => Models\QuizAttempt::class,
            'quiz_answer' => Models\QuizAnswer::class,
            'discussion' => Models\Discussion::class,
            'post' => Models\Post::class,
            'conversation' => Models\Conversation::class,
            'message' => Models\Message::class,
            'grade_item' => Models\GradeItem::class,
            'grade' => Models\Grade::class,
            'grade_category' => Models\GradeCategory::class,
            'scale' => Models\Scale::class,
            'outcome' => Models\Outcome::class,
            'file' => Models\File::class,
            'badge' => Models\Badge::class,
            'book_chapter' => Models\BookChapter::class,
            'wiki_page' => Models\WikiPage::class,
            'record' => Models\Record::class,
            'workshop_submission' => Models\WorkshopSubmission::class,
            'glossary_entry' => Models\GlossaryEntry::class,
            'lesson_attempt' => Models\LessonAttempt::class,
            'lti_tool' => Models\LtiTool::class,
        ]);
    }
}
