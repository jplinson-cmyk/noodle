<?php

namespace Tests\Feature\Review;

use App\Accounts\CustomFields;
use App\Accounts\PeopleImport;
use App\Enums\CourseRole;
use App\Enums\SiteRole;
use App\Enums\WorkshopPhase;
use App\Livewire\Accounts\MoreDetails;
use App\Livewire\Admin\UserEdit;
use App\Livewire\Assignments\AssignmentHome;
use App\Livewire\Courses\Catalogue;
use App\Livewire\Courses\EditCourse;
use App\Livewire\Grades\CourseGrades;
use App\Livewire\Grades\History;
use App\Livewire\Grades\ScaleList;
use App\Livewire\Grades\Summary;
use App\Livewire\Grades\UserReport;
use App\Livewire\Profile\EditBadge;
use App\Livewire\Workshop\Assess;
use App\Livewire\Workshop\SubmissionForm;
use App\Models\ProfileField;
use App\Models\User;
use App\Models\WorkshopSubmission;
use Illuminate\Support\Facades\Notification;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\Feature\Activities\ActivitiesTestCase;

/** Staff and their own account, and pages that are still open after the right to see them is gone. */
class V3AccessTest extends ActivitiesTestCase
{
    /** @return array<string, array{string}> */
    public static function siteStaff(): array
    {
        return ['admin' => ['admin'], 'manager' => ['manager']];
    }

    #[DataProvider('siteStaff')]
    public function test_site_staff_cannot_change_their_own_address_without_their_password(string $role): void
    {
        Notification::fake();
        $me = User::factory()->{$role}()->create(['email' => 'mine@example.com']);

        $page = Livewire::actingAs($me)->test(UserEdit::class, ['user' => $me])
            ->set('email', 'thief@example.com')->call('save')->assertHasErrors('email');
        $this->assertSame('mine@example.com', $me->fresh()->email);
        $this->assertNotNull($me->fresh()->email_verified_at);

        // Their name is no way into the account.
        $page->set('email', 'Mine@example.com ')->set('name', 'New Name')->call('save')->assertHasNoErrors();
        $this->assertSame('New Name', $me->fresh()->name);
    }

    public function test_a_manager_cannot_fill_in_their_own_locked_and_hidden_fields(): void
    {
        ProfileField::factory()->create(['shortname' => 'grade', 'name' => 'Pay grade', 'locked' => true]);
        ProfileField::factory()->create(['shortname' => 'note', 'name' => 'Staff note', 'visibility' => 'hidden']);
        ProfileField::factory()->create(['shortname' => 'house', 'name' => 'House']);
        $manager = User::factory()->manager()->create();
        $fill = fn (User $by) => Livewire::actingAs($by)->test(UserEdit::class, ['user' => $manager])
            ->set('custom.grade', '9')->set('custom.note', 'Great')->set('custom.house', 'Blue')->call('saveFields')->assertHasNoErrors();
        $import = function (string $column) use ($manager): string {
            file_put_contents($path = tempnam(sys_get_temp_dir(), 'csv'), "email,profile_field_{$column}\n{$manager->email},9\n");
            $row = (new PeopleImport($path, ',', 'both', $manager, SiteRole::Member, null))->run(0, 10)[0];
            unlink($path);

            return $row['action'];
        };

        $fill($manager)->assertSee('House')->assertDontSee('Pay grade')->assertDontSee('Staff note');
        $this->assertSame(['house' => 'Blue'], CustomFields::answers($manager));
        $this->assertSame(['error', 'error', 'update'], array_map($import, ['grade', 'note', 'house']));
        $this->assertSame(['house' => '9'], CustomFields::answers($manager));

        $fill(User::factory()->admin()->create())->assertSee('Pay grade');
        $this->assertEquals(['grade' => '9', 'note' => 'Great', 'house' => 'Blue'], CustomFields::answers($manager));
    }

    public function test_saving_extra_fields_is_refused_when_there_is_none_to_fill_in(): void
    {
        ProfileField::factory()->create(['locked' => true]);
        $manager = User::factory()->manager()->create();

        Livewire::actingAs($manager)->test(UserEdit::class, ['user' => $manager])->call('saveFields')->assertForbidden();
        Livewire::test(MoreDetails::class)->call('save')->assertForbidden();
    }

    /** @param  class-string  $page */
    #[TestWith([CourseGrades::class])]
    #[TestWith([History::class])]
    #[TestWith([Summary::class])]
    #[TestWith([UserReport::class])]
    #[TestWith([ScaleList::class])]
    #[TestWith([EditCourse::class])]
    public function test_an_open_page_of_a_deleted_course_is_refused_until_the_course_is_back(string $page): void
    {
        $this->activity('assignment');
        $open = Livewire::actingAs(User::factory()->admin()->create())->test($page, ['course' => $this->course])->assertOk();

        $this->course->delete();
        $open->call('$refresh')->assertNotFound();

        Livewire::test(Catalogue::class)->call('restore', $this->course->id)->assertOk();
        Livewire::test($page, ['course' => $this->course->fresh()])->assertOk();
    }

    public function test_a_page_that_is_still_open_shows_nothing_new_once_the_right_is_gone(): void
    {
        $workshop = $this->activity('workshop');
        $work = WorkshopSubmission::create(['activity_id' => $workshop->id, 'user_id' => $this->student->id, 'title' => 'On rivers', 'submitted_at' => now()]);
        $writer = $this->member();
        $open = fn (User $as, string $page, array $with) => [$as, Livewire::actingAs($as)->test($page, $with)->assertOk()];

        $workshop->workshop->update(['phase' => WorkshopPhase::Submission]);
        $pages = [
            'assignment' => $open($this->student, AssignmentHome::class, ['activity' => $this->activity('assignment')]),
            'handing in' => $open($writer, SubmissionForm::class, ['activity' => $workshop->fresh()]),
            'new badge' => $open($this->teacher, EditBadge::class, ['course' => (string) $this->course->id]),
        ];
        $workshop->workshop->update(['phase' => WorkshopPhase::Assessment]);
        $pages['work of a student'] = $open($this->member(CourseRole::Assistant), Assess::class, ['activity' => $workshop->fresh(), 'submissionId' => $work->id]);

        $this->course->enrolments()->delete();

        foreach ($pages as [$as, $page]) {
            $this->actingAs($as->fresh());
            $page->call('$refresh')->assertNotFound();
        }
    }
}
