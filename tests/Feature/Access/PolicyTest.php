<?php

namespace Tests\Feature\Access;

use App\Activities\ActivityTypes;
use App\Enums\CourseRole;
use App\Enums\SiteRole;
use App\Enums\WorkshopPhase;
use App\Grades\GradeBook;
use App\Messages\Conversations;
use App\Models\Activity;
use App\Models\Backup;
use App\Models\Book;
use App\Models\BookChapter;
use App\Models\Category;
use App\Models\Cohort;
use App\Models\Course;
use App\Models\Discussion;
use App\Models\Enrolment;
use App\Models\GlossaryEntry;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\Post;
use App\Models\QuizAttempt;
use App\Models\Record;
use App\Models\RecordComment;
use App\Models\RecordSet;
use App\Models\Section;
use App\Models\Submission;
use App\Models\User;
use App\Models\Wiki;
use App\Models\WikiPage;
use App\Models\Workshop;
use App\Models\WorkshopSubmission;
use App\People\EnrolmentMethods;
use App\Records\Records;
use App\Wiki\WikiPages;
use Illuminate\Support\Facades\Gate;
use PHPUnit\Framework\Attributes\DataProvider;
use ReflectionClass;
use ReflectionMethod;
use Tests\Feature\Personal\PersonalPolicyTest;

class PolicyTest extends AccessTestCase
{
    /**
     * Columns: admin, manager, teacher, assistant, student, other.
     *
     * @return array<string, array{callable(self, User): mixed, string}>
     */
    public static function permissions(): array
    {
        $member = fn () => User::factory()->create();
        $self = fn (self $t, User $user) => $user;
        $course = fn (self $t) => $t->course;
        $joinable = ['self_enrolment' => true, 'enrolment_key' => 'KEY12345'];
        $deleted = fn (self $t) => tap($t->courseWith($joinable))->delete();

        return [
            'UserPolicy@viewAny' => [fn () => User::class, 'YYffff'],
            'UserPolicy@create a member' => [fn () => [User::class, SiteRole::Member], 'YYffff'],
            'UserPolicy@create a manager' => [fn () => [User::class, SiteRole::Manager], 'Yfffff'],
            'UserPolicy@create an admin' => [fn () => [User::class, SiteRole::Admin], 'Yfffff'],
            'UserPolicy@view someone' => [$member, 'YYffff'],
            'UserPolicy@view self' => [$self, 'YYYYYY'],
            'UserPolicy@update someone' => [$member, 'Yfffff'],
            'UserPolicy@update self' => [$self, 'YYYYYY'],
            'UserPolicy@changeRole of someone' => [$member, 'Yfffff'],
            'UserPolicy@changeRole of self' => [$self, 'ffffff'],
            'UserPolicy@suspend someone' => [$member, 'Yfffff'],
            'UserPolicy@suspend self' => [$self, 'ffffff'],
            'UserPolicy@erase someone' => [$member, 'Yfffff'],
            'UserPolicy@erase self' => [$self, 'ffffff'],

            'CategoryPolicy@create' => [fn () => Category::class, 'YYffff'],
            'CategoryPolicy@update' => [fn () => Category::factory()->create(), 'YYffff'],
            'CategoryPolicy@delete' => [fn () => Category::factory()->create(), 'YYffff'],

            'CoursePolicy@create' => [fn () => Course::class, 'YYffff'],
            'CoursePolicy@delete' => [$course, 'YYfffn'],
            'CoursePolicy@restore' => [$course, 'YYnnnn'],
            'CoursePolicy@restore deleted' => [$deleted, 'YYnnnn'],
            'CoursePolicy@seeInCatalogue' => [$course, 'YYYYYn'],
            'CoursePolicy@seeInCatalogue deleted' => [$deleted, 'nnnnnn'],
            'CoursePolicy@seeInCatalogue when joinable' => [fn (self $t) => $t->courseWith($joinable), 'YYYYYY'],
            'CoursePolicy@seeInCatalogue unpublished' => [fn (self $t) => $t->courseWith(['is_published' => false] + $joinable), 'YYYYnn'],
            'CoursePolicy@view' => [$course, 'YYYYYn'],
            'CoursePolicy@view deleted' => [$deleted, 'nnnnnn'],
            'CoursePolicy@view when joinable' => [fn (self $t) => $t->courseWith($joinable), 'YYYYYf'],
            'CoursePolicy@view unpublished' => [fn (self $t) => $t->courseWith(['is_published' => false]), 'YYYYnn'],
            'CoursePolicy@view not started' => [fn (self $t) => $t->courseWith(['starts_at' => now()->addDay()]), 'YYYYfn'],
            'CoursePolicy@view ended' => [fn (self $t) => $t->courseWith(['ends_at' => now()->subDay()]), 'YYYYYn'],
            'CoursePolicy@update' => [$course, 'YYYffn'],
            'CoursePolicy@update deleted' => [$deleted, 'nnnnnn'],
            'CoursePolicy@update unpublished' => [fn (self $t) => $t->courseWith(['is_published' => false]), 'YYYfnn'],
            'CoursePolicy@selfEnrol with the key' => [fn (self $t) => [$t->courseWith($joinable), 'KEY12345'], 'YYfffY'],
            'CoursePolicy@selfEnrol with a wrong key' => [fn (self $t) => [$t->courseWith($joinable), 'KEY12346'], 'ffffff'],
            'CoursePolicy@selfEnrol without the key' => [fn (self $t) => $t->courseWith($joinable), 'ffffff'],
            'CoursePolicy@selfEnrol switched off' => [fn (self $t) => [$t->courseWith(['self_enrolment' => false] + $joinable), 'KEY12345'], 'nnnnnn'],
            'CoursePolicy@selfEnrol unpublished' => [fn (self $t) => [$t->courseWith(['is_published' => false] + $joinable), 'KEY12345'], 'nnnnnn'],
            'CoursePolicy@viewParticipants' => [$course, 'YYYYfn'],
            'CoursePolicy@seeParticipants' => [$course, 'YYYYYn'],
            'CoursePolicy@viewGroups' => [$course, 'YYYYfn'],
            'CoursePolicy@manageGroups' => [$course, 'YYYffn'],
            'CoursePolicy@viewLogs' => [$course, 'YYYffn'],
            'CoursePolicy@switchRole' => [$course, 'YYYffn'],
            'CoursePolicy@viewReports' => [$course, 'YYYYfn'],
            'CoursePolicy@viewGradebook' => [$course, 'YYYYfn'],
            'CoursePolicy@viewGradebook deleted' => [$deleted, 'nnnnnn'],
            'CoursePolicy@viewOwnGrades' => [$course, 'ffffYn'],
            'CoursePolicy@viewOwnGrades unpublished' => [fn (self $t) => $t->courseWith(['is_published' => false]), 'ffffnn'],

            'EnrolmentPolicy@create a student' => [fn (self $t) => [Enrolment::class, $t->course, CourseRole::Student], 'YYYffn'],
            'EnrolmentPolicy@create a student in a deleted course' => [fn (self $t) => [Enrolment::class, $deleted($t), CourseRole::Student], 'nnnnnn'],
            'EnrolmentPolicy@create an assistant' => [fn (self $t) => [Enrolment::class, $t->course, CourseRole::Assistant], 'YYYffn'],
            'EnrolmentPolicy@create a teacher' => [fn (self $t) => [Enrolment::class, $t->course, CourseRole::Teacher], 'YYfffn'],
            'EnrolmentPolicy@update student to assistant' => [fn (self $t) => [$t->enrolmentOf($t->student), CourseRole::Assistant], 'YYYffn'],
            'EnrolmentPolicy@update student to teacher' => [fn (self $t) => [$t->enrolmentOf($t->student), CourseRole::Teacher], 'YYfffn'],
            'EnrolmentPolicy@update teacher to student' => [fn (self $t) => [$t->enrolmentOf($t->people['teacher']), CourseRole::Student], 'YYfffn'],
            'EnrolmentPolicy@end a student' => [fn (self $t) => $t->enrolmentOf($t->student), 'YYYffn'],
            'EnrolmentPolicy@end a teacher' => [fn (self $t) => $t->enrolmentOf($t->people['teacher']), 'YYfffn'],
            'EnrolmentPolicy@changeMethod without teachers' => [fn (self $t) => [Enrolment::class, EnrolmentMethods::all($t->course)->firstWhere('type', 'self')], 'YYYffn'],
            'EnrolmentPolicy@changeMethod with teachers' => [fn (self $t) => [Enrolment::class, EnrolmentMethods::all($t->course)->firstWhere('type', 'manual')], 'YYfffn'],

            'ActivityPolicy@view' => [fn (self $t) => $t->activity(), 'YYYYYn'],
            'ActivityPolicy@view closed' => [fn (self $t) => $t->activity(attributes: ['closes_at' => now()]), 'YYYYYn'],
            'ActivityPolicy@view not yet open' => [fn (self $t) => $t->activity(attributes: ['opens_at' => now()->addDay()]), 'YYYYfn'],
            'ActivityPolicy@view hidden' => [fn (self $t) => $t->activity(attributes: ['is_visible' => false]), 'YYYYnn'],
            'ActivityPolicy@view in a hidden section' => [fn (self $t) => $t->activity(attributes: ['section_id' => Section::factory()->hidden()->for($t->course)->create()->id]), 'YYYYnn'],
            'ActivityPolicy@view deleted' => [fn (self $t) => tap($t->activity())->delete(), 'nnnnnn'],
            'ActivityPolicy@view in a deleted course' => [function (self $t) {
                $activity = $t->activity();
                $t->course->delete();

                return $activity;
            }, 'nnnnnn'],
            'ActivityPolicy@create' => [fn (self $t) => [Activity::class, $t->course], 'YYYffn'],
            'ActivityPolicy@update' => [fn (self $t) => $t->activity(), 'YYYffn'],
            'ActivityPolicy@update deleted' => [fn (self $t) => tap($t->activity())->delete(), 'nnnnnn'],
            'ActivityPolicy@update hidden' => [fn (self $t) => $t->activity(attributes: ['is_visible' => false]), 'YYYfnn'],
            'ActivityPolicy@delete' => [fn (self $t) => $t->activity(), 'YYYffn'],
            'ActivityPolicy@restore' => [fn (self $t) => tap($t->activity())->delete(), 'YYYnnn'],
            'ActivityPolicy@participate' => [fn (self $t) => $t->activity('assignment'), 'ffffYn'],
            'ActivityPolicy@participate closed' => [fn (self $t) => $t->activity('assignment', ['closes_at' => now()]), 'fffffn'],
            'ActivityPolicy@participate not yet open' => [fn (self $t) => $t->activity('assignment', ['opens_at' => now()->addDay()]), 'fffffn'],
            'ActivityPolicy@participate hidden' => [fn (self $t) => $t->activity('assignment', ['is_visible' => false]), 'ffffnn'],
            'ActivityPolicy@participate after the course ended' => [function (self $t) {
                $t->courseWith(['ends_at' => now()->subDay()]);

                return $t->activity('assignment');
            }, 'fffffn'],
            'ActivityPolicy@participate closed, with own extension' => [function (self $t) {
                $activity = $t->activity('assignment', ['closes_at' => now()->subDay()]);
                Submission::factory()->for($activity)->for($t->student)->create(['extended_until' => now()->addDay()]);

                return $activity;
            }, 'ffffYn'],
            'ActivityPolicy@complete' => [fn (self $t) => $t->activity(attributes: ['completion_rule' => 'manual']), 'ffffYn'],
            'ActivityPolicy@complete under another rule' => [fn (self $t) => $t->activity(attributes: ['completion_rule' => 'viewed']), 'fffffn'],
            'ActivityPolicy@complete hidden' => [fn (self $t) => $t->activity(attributes: ['completion_rule' => 'manual', 'is_visible' => false]), 'ffffnn'],

            'SubmissionPolicy@view own, for the student' => [fn (self $t) => $t->submission('submitted'), 'YYYYYn'],
            'SubmissionPolicy@view a draft' => [fn (self $t) => $t->submission(), 'nnnnYn'],
            'SubmissionPolicy@update a draft' => [fn (self $t) => $t->submission(), 'ffffYn'],
            'SubmissionPolicy@update submitted work' => [fn (self $t) => $t->submission('submitted'), 'fffffn'],
            'SubmissionPolicy@update marked work' => [fn (self $t) => $t->submission('marked'), 'fffffn'],
            'SubmissionPolicy@submit a draft' => [fn (self $t) => $t->submission(), 'ffffYn'],
            'SubmissionPolicy@submit after closing' => [fn (self $t) => $t->submission(activity: ['closes_at' => now()]), 'fffffn'],
            'SubmissionPolicy@mark' => [fn (self $t) => $t->submission('submitted'), 'YYYYfn'],
            'SubmissionPolicy@reopen' => [fn (self $t) => $t->submission('marked'), 'YYYYfn'],
            'SubmissionPolicy@extend' => [fn (self $t) => $t->submission(), 'YYYYfn'],

            'QuizAttemptPolicy@view own, for the student' => [fn (self $t) => $t->attempt(), 'YYYYYn'],
            'QuizAttemptPolicy@update' => [fn (self $t) => $t->attempt(), 'ffffYn'],
            'QuizAttemptPolicy@update when time is up' => [fn (self $t) => $t->attempt(attempt: ['expires_at' => now()]), 'fffffn'],
            'QuizAttemptPolicy@update finished' => [fn (self $t) => $t->attempt('graded'), 'fffffn'],
            'QuizAttemptPolicy@submit' => [fn (self $t) => $t->attempt(attempt: ['expires_at' => now()->addMinute()]), 'ffffYn'],
            'QuizAttemptPolicy@submit when time is up' => [fn (self $t) => $t->attempt(attempt: ['expires_at' => now()]), 'fffffn'],
            'QuizAttemptPolicy@review' => [fn (self $t) => $t->attempt('graded'), 'YYYYYn'],
            'QuizAttemptPolicy@review in progress' => [fn (self $t) => $t->attempt(), 'YYYYfn'],
            'QuizAttemptPolicy@review, score only' => [fn (self $t) => $t->attempt('graded', ['review' => ['open' => ['marks' => true], 'closed' => ['attempt' => true]]], attempt: ['submitted_at' => now()->subHour()]), 'YYYYfn'],
            'QuizAttemptPolicy@review before closing' => [fn (self $t) => $t->attempt('graded', ['review' => ['open' => ['marks' => true], 'closed' => ['attempt' => true]]], activity: ['closes_at' => now()->addDay()], attempt: ['submitted_at' => now()->subHour()]), 'YYYYfn'],
            'QuizAttemptPolicy@review with no closing date' => [fn (self $t) => $t->attempt('graded', ['review' => ['open' => ['marks' => true], 'closed' => ['attempt' => true]]], attempt: ['submitted_at' => now()->subHour()]), 'YYYYfn'],
            'QuizAttemptPolicy@review after closing' => [fn (self $t) => $t->attempt('graded', ['review' => ['open' => ['marks' => true], 'closed' => ['attempt' => true]]], activity: ['closes_at' => now()], attempt: ['submitted_at' => now()->subHour()]), 'YYYYYn'],
            'QuizAttemptPolicy@review before release' => [fn (self $t) => $t->attempt('graded', released: false), 'YYYYfn'],
            'QuizAttemptPolicy@mark' => [fn (self $t) => $t->attempt('submitted'), 'YYYYfn'],

            'GradeItemPolicy@create' => [fn (self $t) => [GradeItem::class, $t->course], 'YYYffn'],
            'GradeItemPolicy@create in a deleted course' => [fn (self $t) => [GradeItem::class, $deleted($t)], 'nnnnnn'],
            'GradeItemPolicy@update' => [fn (self $t) => $t->gradeItem(), 'YYYffn'],
            'GradeItemPolicy@delete' => [fn (self $t) => $t->gradeItem(), 'YYYffn'],
            'GradePolicy@view released, own for the student' => [fn (self $t) => $t->grade(), 'YYYYYn'],
            'GradePolicy@view not released' => [fn (self $t) => $t->grade(['is_visible' => false]), 'YYYYnn'],
            'GradePolicy@update' => [fn (self $t) => $t->grade(), 'YYYYfn'],
            'GradePolicy@update with no mark yet' => [fn (self $t) => [Grade::class, $t->gradeItem(), $t->student], 'YYYYfn'],

            'DiscussionPolicy@view' => [fn (self $t) => $t->discussion(), 'YYYYYn'],
            'DiscussionPolicy@view before its display dates' => [fn (self $t) => $t->discussion(['display_from' => now()->addDay()]), 'YYYYnn'],
            'DiscussionPolicy@create' => [fn (self $t) => [Discussion::class, $t->activity('forum')], 'YYYYYn'],
            'DiscussionPolicy@create an announcement' => [fn (self $t) => [Discussion::class, $t->activity('forum', settings: ['students_can_start' => false])], 'YYYYfn'],
            'DiscussionPolicy@create in a closed forum' => [fn (self $t) => [Discussion::class, $t->activity('forum', ['closes_at' => now()])], 'YYYYfn'],
            'DiscussionPolicy@reply' => [fn (self $t) => $t->discussion(), 'YYYYYn'],
            'DiscussionPolicy@reply when locked' => [fn (self $t) => $t->discussion(['is_locked' => true]), 'YYYYfn'],
            'DiscussionPolicy@reply in a closed forum' => [fn (self $t) => $t->discussion(activity: ['closes_at' => now()]), 'YYYYfn'],
            'DiscussionPolicy@moderate' => [fn (self $t) => $t->discussion(), 'YYYYfn'],

            'PostPolicy@view' => [fn (self $t) => $t->reply(User::factory()->create()), 'YYYYYn'],
            'PostPolicy@view a private reply to someone else' => [fn (self $t) => tap($t->reply(User::factory()->create()))->update(['private_to_user_id' => User::factory()->create()->id]), 'YYYYnn'],
            'PostPolicy@reply' => [fn (self $t) => $t->reply(User::factory()->create()), 'YYYYYn'],
            'PostPolicy@rate' => [fn (self $t) => $t->reply(User::factory()->create(), settings: ['rating_roles' => 'staff']), 'YYYYfn'],
            'PostPolicy@rate when everyone may' => [fn (self $t) => $t->reply(User::factory()->create(), settings: ['rating_roles' => 'all']), 'YYYYYn'],
            'PostPolicy@rate own' => [fn (self $t, User $user) => $t->reply($user, settings: ['rating_roles' => 'all']), 'fffffn'],
            'PostPolicy@update own' => [fn (self $t, User $user) => $t->reply($user), 'YYYYYn'],
            'PostPolicy@update own, locked' => [fn (self $t, User $user) => $t->reply($user, ['is_locked' => true]), 'YYYYfn'],
            'PostPolicy@update own, removed' => [fn (self $t, User $user) => tap($t->reply($user))->delete(), 'fffffn'],
            "PostPolicy@update someone else's" => [fn (self $t) => $t->reply(User::factory()->create()), 'YYYYfn'],
            'PostPolicy@update own, after the edit window' => [function (self $t, User $user) {
                $post = $t->reply($user);
                $t->travel(31)->minutes();

                return $post;
            }, 'YYYYfn'],
            'PostPolicy@delete own' => [fn (self $t, User $user) => $t->reply($user), 'YYYYYn'],
            'PostPolicy@delete own, locked' => [fn (self $t, User $user) => $t->reply($user, ['is_locked' => true]), 'YYYYfn'],
            "PostPolicy@delete someone else's" => [fn (self $t) => $t->reply(User::factory()->create()), 'YYYYfn'],
            'PostPolicy@delete own opening post' => [fn (self $t, User $user) => Post::factory()->for($t->discussion())->for($user)->create(), 'fffffn'],

            'GlossaryEntryPolicy@view own, for the student' => [fn (self $t) => $t->glossaryEntry(), 'YYYYYn'],
            'GlossaryEntryPolicy@view waiting for approval' => [fn (self $t) => $t->glossaryEntry(['is_approved' => false, 'user_id' => $t->people['teacher']->id]), 'YYYYnn'],
            'GlossaryEntryPolicy@create' => [fn (self $t) => [GlossaryEntry::class, $t->glossaryEntry()->activity], 'YYYYYn'],
            'GlossaryEntryPolicy@create in a closed glossary' => [fn (self $t) => [GlossaryEntry::class, $t->glossaryEntry(activity: ['closes_at' => now()])->activity], 'YYYYfn'],
            'GlossaryEntryPolicy@update own, for the student' => [fn (self $t) => $t->glossaryEntry(), 'YYYYYn'],
            "GlossaryEntryPolicy@update someone else's" => [fn (self $t) => $t->glossaryEntry(['user_id' => $t->people['teacher']->id]), 'YYYYfn'],
            'GlossaryEntryPolicy@update own, after the edit window' => [fn (self $t) => $t->glossaryEntry(['created_at' => now()->subMinutes(31)], ['always_editable' => false]), 'YYYYfn'],
            'GlossaryEntryPolicy@approve' => [fn (self $t) => $t->glossaryEntry(['is_approved' => false]), 'YYYYfn'],
            'GlossaryEntryPolicy@comment' => [fn (self $t) => $t->glossaryEntry(settings: ['allows_comments' => true]), 'YYYYYn'],
            'GlossaryEntryPolicy@comment when switched off' => [fn (self $t) => $t->glossaryEntry(), 'fffffn'],

            // The rows of the calendar, badge and profile rules are in PersonalPolicyTest.
            'ActivityPolicy@attempt' => [fn (self $t) => $t->activity('quiz'), 'ffffYn'],
            'ActivityPolicy@attempt closed' => [fn (self $t) => $t->activity('quiz', ['closes_at' => now()]), 'fffffn'],
            'ActivityPolicy@attempt hidden' => [fn (self $t) => $t->activity('quiz', ['is_visible' => false]), 'ffffnn'],
            'ActivityPolicy@attempt something that is no quiz' => [fn (self $t) => $t->activity('assignment'), 'fffffn'],

            'UserPolicy@resetSignIn of someone' => [$member, 'Yfffff'],
            'UserPolicy@resetSignIn of self' => [$self, 'ffffff'],
            'CohortPolicy@viewAny' => [fn () => Cohort::class, 'YYffff'],
            'CohortPolicy@create' => [fn () => Cohort::class, 'YYffff'],
            'CohortPolicy@update' => [fn () => Cohort::factory()->create(), 'YYffff'],
            'CohortPolicy@delete' => [fn () => Cohort::factory()->create(), 'YYffff'],

            'CoursePolicy@copy' => [$course, 'YYfffn'],
            'CoursePolicy@viewOwnGradebook' => [$course, 'ffffYn'],
            'CoursePolicy@viewOwnGradebook when switched off' => [fn (self $t) => $t->courseWith(['show_grades' => false]), 'fffffn'],
            'CoursePolicy@viewOwnCompletion' => [fn (self $t) => $t->courseWith(['completion_criteria' => ['match' => 'all']]), 'ffffYn'],
            'CoursePolicy@viewOwnCompletion without conditions' => [$course, 'fffffn'],
            'CoursePolicy@completeSelf' => [fn (self $t) => $t->courseWith(['completion_criteria' => ['match' => 'all', 'self' => true]]), 'ffffYn'],
            'CoursePolicy@completeSelf when nobody asks' => [fn (self $t) => $t->courseWith(['completion_criteria' => ['match' => 'all']]), 'fffffn'],

            'BackupPolicy@viewAny' => [fn () => Backup::class, 'YYffff'],
            'BackupPolicy@view content only' => [fn (self $t) => $t->backup(people: false), 'YYYnnn'],
            'BackupPolicy@view with people' => [fn (self $t) => $t->backup(people: true), 'YYnnnn'],
            'BackupPolicy@delete content only' => [fn (self $t) => $t->backup(people: false), 'YYYnnn'],
            'BackupPolicy@delete with people' => [fn (self $t) => $t->backup(people: true), 'YYnnnn'],

            'BookChapterPolicy@view' => [fn (self $t) => $t->chapter(), 'YYYYYn'],
            'BookChapterPolicy@view hidden' => [fn (self $t) => $t->chapter(['is_hidden' => true]), 'YYYYnn'],
            'BookChapterPolicy@update' => [fn (self $t) => $t->chapter(), 'YYYffn'],

            'RecordPolicy@view' => [fn (self $t) => $t->record($t->people['teacher']), 'YYYYYn'],
            'RecordPolicy@view waiting for approval' => [fn (self $t) => $t->record($t->person(CourseRole::Student), ['needs_approval' => true]), 'YYYYnn'],
            'RecordPolicy@create' => [fn (self $t) => [Record::class, $t->database()], 'YYYYYn'],
            'RecordPolicy@create in a closed database' => [fn (self $t) => [Record::class, $t->database([], ['closes_at' => now()])], 'YYYYfn'],
            'RecordPolicy@update own, for the student' => [fn (self $t) => $t->record($t->student), 'YYYYYn'],
            "RecordPolicy@update someone else's" => [fn (self $t) => $t->record($t->people['teacher']), 'YYYYfn'],
            'RecordPolicy@delete own, for the student' => [fn (self $t) => $t->record($t->student), 'YYYYYn'],
            "RecordPolicy@delete someone else's" => [fn (self $t) => $t->record($t->people['teacher']), 'YYYYfn'],
            'RecordPolicy@comment' => [fn (self $t) => $t->record($t->student, ['allows_comments' => true]), 'YYYYYn'],
            'RecordPolicy@comment when switched off' => [fn (self $t) => $t->record($t->student), 'fffffn'],
            'RecordPolicy@deleteComment own, for the student' => [fn (self $t) => $t->recordComment($t->student), 'YYYYYn'],
            "RecordPolicy@deleteComment someone else's" => [fn (self $t) => $t->recordComment($t->people['teacher']), 'YYYYfn'],
            'RecordPolicy@moderate' => [fn (self $t) => [Record::class, $t->database()], 'YYYYfn'],
            'RecordPolicy@contribute' => [fn (self $t) => [Record::class, $t->database()], 'ffffYn'],
            'RecordPolicy@contribute when read only' => [fn (self $t) => [Record::class, $t->database(['read_only_from' => now()->subDay()])], 'fffffn'],

            'WikiPagePolicy@view' => [fn (self $t) => $t->wikiPage(), 'YYYYYn'],
            "WikiPagePolicy@view in a classmate's own wiki" => [fn (self $t) => $t->wikiPage(['mode' => 'individual']), 'YYYYnn'],
            'WikiPagePolicy@create' => [fn (self $t) => [WikiPage::class, $t->wikiPage()->activity, 'all'], 'YYYYYn'],
            'WikiPagePolicy@update' => [fn (self $t) => $t->wikiPage(), 'YYYYYn'],
            'WikiPagePolicy@update in a closed wiki' => [fn (self $t) => $t->wikiPage([], ['closes_at' => now()]), 'YYYYfn'],
            'WikiPagePolicy@moderate' => [fn (self $t) => $t->wikiPage(), 'YYYYfn'],
            'WikiPagePolicy@deleteComment own, for the student' => [fn (self $t) => [$page = $t->wikiPage(), WikiPages::comment($page, $t->student, 'Hi')], 'YYYYYn'],
            "WikiPagePolicy@deleteComment someone else's" => [fn (self $t) => [$page = $t->wikiPage(), WikiPages::comment($page, $t->people['teacher'], 'Hi')], 'YYYYfn'],

            'WorkshopSubmissionPolicy@view own, for the student' => [fn (self $t) => $t->workshopWork(WorkshopPhase::Submission), 'YYYYYn'],
            "WorkshopSubmissionPolicy@view a classmate's" => [fn (self $t) => $t->workshopWork(WorkshopPhase::Assessment, $t->person(CourseRole::Student)), 'YYYYnn'],
            'WorkshopSubmissionPolicy@create' => [fn (self $t) => [WorkshopSubmission::class, $t->workshopWork(WorkshopPhase::Submission, $t->person(CourseRole::Student))->activity], 'ffffYn'],
            'WorkshopSubmissionPolicy@create while assessing' => [fn (self $t) => [WorkshopSubmission::class, $t->workshopWork(WorkshopPhase::Assessment, $t->person(CourseRole::Student))->activity], 'fffffn'],
            'WorkshopSubmissionPolicy@update own, for the student' => [fn (self $t) => $t->workshopWork(WorkshopPhase::Submission), 'ffffYn'],
            'WorkshopSubmissionPolicy@update own while assessing' => [fn (self $t) => $t->workshopWork(WorkshopPhase::Assessment), 'fffffn'],
            'WorkshopSubmissionPolicy@delete own, for the student' => [fn (self $t) => $t->workshopWork(WorkshopPhase::Submission), 'ffffYn'],
            "WorkshopSubmissionPolicy@assess a classmate's, not allocated" => [fn (self $t) => $t->workshopWork(WorkshopPhase::Assessment, $t->person(CourseRole::Student)), 'YYYYnn'],
            'WorkshopSubmissionPolicy@assess before the phase' => [fn (self $t) => $t->workshopWork(WorkshopPhase::Submission), 'fffffn'],
            'WorkshopSubmissionPolicy@evaluate' => [fn (self $t) => $t->workshopWork(WorkshopPhase::Evaluation), 'YYYYfn'],
            'WorkshopSubmissionPolicy@evaluate before the phase' => [fn (self $t) => $t->workshopWork(WorkshopPhase::Assessment), 'fffffn'],

            // Messages are private to their members, so no role gives anything.
            'ConversationPolicy@view between other people' => [fn () => Conversations::between(User::factory()->create(), User::factory()->create()), 'nnnnnn'],
            'ConversationPolicy@view own' => [fn (self $t, User $user) => Conversations::between($user, User::factory()->create()), 'YYYYYY'],
            'ConversationPolicy@send between other people' => [fn () => Conversations::between(User::factory()->create(), User::factory()->create()), 'nnnnnn'],
            'ConversationPolicy@send to a stranger' => [fn (self $t, User $user) => Conversations::between($user, User::factory()->create()), 'YYffff'],
        ];
    }

    /**
     * An entry the student wrote.
     *
     * @param  array<string, mixed>  $values
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $activity
     */
    private function glossaryEntry(array $values = [], array $settings = [], array $activity = []): GlossaryEntry
    {
        $glossary = Activity::factory()->for($this->course)->create(['type' => 'glossary'] + $activity);
        $type = ActivityTypes::get('glossary');
        $type->save($glossary, $settings + $type->defaults());

        return GlossaryEntry::create($values + [
            'activity_id' => $glossary->id, 'user_id' => $this->student->id, 'concept' => 'Reef', 'sort_key' => 'reef', 'definition' => 'Coral.', 'is_approved' => true,
        ])->refresh();
    }

    #[DataProvider('permissions')]
    public function test_each_role_gets_exactly_what_the_design_allows(callable $arguments, string $expected): void
    {
        preg_match('/@(\w+)/', (string) $this->dataName(), $ability);

        $this->assertAccess($expected, function (User $user) use ($arguments, $ability): int {
            $answer = Gate::forUser($user)->inspect($ability[1], $arguments($this, $user));

            return $answer->allowed() ? 200 : ($answer->status() ?? 403);
        });
    }

    public function test_every_policy_method_is_in_the_table(): void
    {
        $tested = array_map(fn (string $name) => preg_replace('/^(\w+@\w+).*$/', '$1', $name), array_keys(self::permissions() + PersonalPolicyTest::permissions()));

        foreach (glob(app_path('Policies/*Policy.php')) as $file) {
            $class = new ReflectionClass('App\\Policies\\'.basename($file, '.php'));

            // Files have their own test, because they are read over HTTP.
            if ($class->isAbstract() || $class->getShortName() === 'FilePolicy') {
                continue;
            }

            foreach ($class->getMethods(ReflectionMethod::IS_PUBLIC) as $method) {
                $this->assertContains($class->getShortName().'@'.$method->getName(), $tested);
            }
        }
    }

    public function test_only_an_admin_opens_settings_and_the_audit_log(): void
    {
        foreach (['manage-settings', 'view-audit-log'] as $gate) {
            $this->assertAccess('Yfffff', fn (User $user) => Gate::forUser($user)->allows($gate) ? 200 : 403);
        }
    }

    public function test_the_last_admin_who_can_sign_in_is_protected(): void
    {
        $target = $this->people['admin'];
        $locked = User::factory()->admin()->suspended()->create();

        foreach (['changeRole', 'suspend', 'erase'] as $ability) {
            $this->assertFalse(Gate::forUser($locked)->allows($ability, $target));
        }

        $this->assertTrue(Gate::forUser(User::factory()->admin()->create())->allows('suspend', $target));
    }

    public function test_a_classmate_sees_none_of_another_students_work(): void
    {
        $classmate = $this->person(CourseRole::Student);

        foreach ([$this->submission('submitted'), $this->attempt('graded'), $this->grade()] as $work) {
            $this->assertSame(404, Gate::forUser($classmate)->inspect('view', $work)->status());
        }

        $this->assertTrue(Gate::forUser($classmate)->denies('update', $this->submission()));
        $this->assertTrue(Gate::forUser($classmate)->denies('submit', $this->attempt()));
        $this->assertTrue(Gate::forUser($classmate)->denies('review', $this->attempt('graded')));
    }

    public function test_an_ended_enrolment_gives_no_access_until_the_person_joins_again_and_a_suspended_one_never_does(): void
    {
        $this->courseWith(['self_enrolment' => true, 'enrolment_key' => 'KEY12345']);
        $work = [$this->activity(), $this->submission('submitted'), $this->attempt(), $this->grade()];
        $this->enrolmentOf($this->student)->update(['ended_at' => now()]);
        $gate = Gate::forUser($this->student->fresh());

        foreach ([$this->course, ...$work] as $record) {
            $this->assertTrue($gate->denies('view', $record));
        }

        $this->assertTrue($gate->denies('selfEnrol', [$this->course, 'KEY12346']));
        $this->assertTrue($gate->allows('selfEnrol', [$this->course, 'KEY12345']));

        $this->enrolmentOf($this->student)->update(['ended_at' => null, 'status' => 'suspended']);
        $this->assertTrue($gate->denies('selfEnrol', [$this->course, 'KEY12345']));
    }

    public function test_a_manager_who_studies_in_the_course_takes_part_but_never_marks_themselves(): void
    {
        $manager = User::factory()->manager()->enrolledIn($this->course)->create();
        $activity = $this->activity('assignment');
        $own = Submission::factory()->submitted()->for($activity)->for($manager)->create();
        $attempt = QuizAttempt::factory()->submitted()->for($this->activity('quiz'))->for($manager)->create();
        $item = $this->gradeItem();
        $gate = Gate::forUser($manager);

        $this->assertTrue($gate->allows('participate', $activity));
        $this->assertTrue($gate->allows('mark', $this->submission('submitted')));

        foreach (['mark', 'reopen', 'extend'] as $ability) {
            $this->assertTrue($gate->denies($ability, $own));
        }

        $this->assertTrue($gate->denies('mark', $attempt));
        $this->assertTrue($gate->denies('update', [Grade::class, $item, $manager]));
        $this->assertTrue($gate->denies('update', Grade::factory()->for($item)->for($manager)->create()));
    }

    public function backup(bool $people): Backup
    {
        return Backup::create(['course_id' => $this->course->id, 'status' => 'done', 'path' => 'backups/one.zip', 'options' => ['people' => $people]]);
    }

    /** @param  array<string, mixed>  $values */
    public function chapter(array $values = []): BookChapter
    {
        $book = $this->withSettings('book', Book::class);
        BookChapter::factory()->create(['activity_id' => $book->id]);

        return BookChapter::factory()->create(['activity_id' => $book->id] + $values)->refresh();
    }

    /**
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $activity
     */
    public function database(array $settings = [], array $activity = []): Activity
    {
        return $this->withSettings('database', RecordSet::class, $settings, $activity);
    }

    /** @param  array<string, mixed>  $settings */
    public function record(User $by, array $settings = []): Record
    {
        return Records::save($this->database($settings), $by, []);
    }

    /** @return array{Record, RecordComment} */
    public function recordComment(User $by): array
    {
        $record = $this->record($this->student, ['allows_comments' => true]);

        return [$record, $record->comments()->create(['user_id' => $by->id, 'body' => 'Hi'])];
    }

    /**
     * A page the teacher wrote, in the shared wiki or in a classmate's own one.
     *
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $activity
     */
    public function wikiPage(array $settings = [], array $activity = []): WikiPage
    {
        $teacher = $this->people['teacher'];

        return WikiPages::write($this->withSettings('wiki', Wiki::class, $settings, $activity), $settings === [] ? 'all' : "u{$this->person(CourseRole::Student)->id}", 'Home', 'Text', $teacher, 0);
    }

    /** Work handed in by the student, or by someone else. */
    public function workshopWork(WorkshopPhase $phase, ?User $by = null): WorkshopSubmission
    {
        return WorkshopSubmission::create([
            'activity_id' => $this->withSettings('workshop', Workshop::class, ['phase' => $phase])->id,
            'user_id' => ($by ?? $this->student)->id, 'title' => 'My essay', 'body' => 'Text', 'submitted_at' => now(),
        ])->refresh();
    }

    /**
     * @param  class-string  $model
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $activity
     */
    private function withSettings(string $type, string $model, array $settings = [], array $activity = []): Activity
    {
        $made = Activity::factory()->for($this->course)->create(['type' => $type] + $activity);
        $model::factory()->create(['activity_id' => $made->id] + $settings);

        return $made->fresh();
    }

    /** @param array<string, mixed> $activity */
    public function submission(?string $state = null, array $activity = []): Submission
    {
        $factory = Submission::factory()->for($this->activity('assignment', $activity))->for($this->student);

        return ($state ? $factory->{$state}() : $factory)->create();
    }

    /**
     * @param  array<string, mixed>  $settings
     * @param  array<string, mixed>  $activity
     * @param  array<string, mixed>  $attempt
     */
    public function attempt(?string $state = null, array $settings = [], array $activity = [], array $attempt = [], bool $released = true): QuizAttempt
    {
        $quiz = $this->activity('quiz', $activity, $settings);
        GradeBook::itemFor($quiz)->update(['is_visible' => $released]);
        $factory = QuizAttempt::factory()->for($quiz)->for($this->student);

        return ($state ? $factory->{$state}() : $factory)->create($attempt);
    }

    /** @param array<string, mixed> $attributes */
    public function gradeItem(array $attributes = []): GradeItem
    {
        return GradeItem::factory()->create(['course_id' => $this->course->id] + $attributes);
    }

    /** @param array<string, mixed> $item */
    public function grade(array $item = []): Grade
    {
        return Grade::factory()->for($this->gradeItem($item))->for($this->student)->create();
    }

    /**
     * @param  array<string, mixed>  $attributes
     * @param  array<string, mixed>  $activity
     */
    public function discussion(array $attributes = [], array $activity = []): Discussion
    {
        return Discussion::factory()->for($this->activity('forum', $activity))->create($attributes);
    }

    /**
     * @param  array<string, mixed>  $discussion
     * @param  array<string, mixed>  $settings
     */
    public function reply(User $user, array $discussion = [], array $settings = []): Post
    {
        $discussion = $this->discussion($discussion);
        $discussion->activity->forum->update($settings);

        return Post::factory()->for($discussion)->for($user)->create([
            'parent_id' => Post::factory()->for($discussion)->create()->id,
        ]);
    }
}
