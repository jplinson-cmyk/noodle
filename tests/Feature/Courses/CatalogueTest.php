<?php

namespace Tests\Feature\Courses;

use App\Enums\CourseRole;
use App\Enums\SiteRole;
use App\Livewire\Courses\Catalogue;
use App\Models\Category;
use App\Models\Course;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;

class CatalogueTest extends CoursesTestCase
{
    public function test_signed_out_visitors_are_sent_to_sign_in(): void
    {
        $course = $this->course();

        foreach ([route('courses.index'), route('courses.create'), route('courses.edit', $course), route('courses.join', $course), route('courses.participants', $course)] as $url) {
            $this->get($url)->assertRedirect(route('login'));
        }
    }

    public function test_the_list_agrees_with_the_policy_for_every_kind_of_person(): void
    {
        $courses = collect([
            $this->course(['title' => 'Open course', 'self_enrolment' => true]),
            $this->course(['title' => 'Closed course']),
            $this->course(['title' => 'Draft course', 'is_published' => false, 'self_enrolment' => true]),
            $this->course(['title' => 'Future course', 'starts_at' => now()->addWeek()]),
        ]);

        $people = [
            $this->siteUser(SiteRole::Admin), $this->siteUser(SiteRole::Manager), User::factory()->create(),
        ];
        foreach (CourseRole::cases() as $role) {
            foreach ([false, true] as $ended) {
                $people[] = $person = User::factory()->create();
                $courses->each(fn (Course $course) => $course->enrolments()->create(['user_id' => $person->id, 'role' => $role, 'ended_at' => $ended ? now() : null]));
            }
        }

        foreach ($people as $person) {
            $page = Livewire::actingAs($person)->test(Catalogue::class)->assertOk();

            foreach ($courses as $course) {
                Gate::forUser($person)->allows('seeInCatalogue', $course) ? $page->assertSee($course->title) : $page->assertDontSee($course->title);
            }
        }
    }

    public function test_a_student_never_sees_a_draft(): void
    {
        $course = $this->course(['is_published' => false, 'title' => 'Secret draft']);

        Livewire::actingAs($this->enrolled($course, CourseRole::Student))->test(Catalogue::class)
            ->assertDontSee('Secret draft')
            ->set('search', 'Secret')->assertDontSee('Secret draft')
            ->set('status', 'draft')->assertDontSee('Secret draft');
    }

    public function test_a_student_sees_the_start_date_instead_of_a_link_before_the_course_starts(): void
    {
        $course = $this->course(['starts_at' => now()->addWeek()]);

        Livewire::actingAs($this->enrolled($course, CourseRole::Student))->test(Catalogue::class)
            ->assertSee('Starts on')
            ->assertDontSeeHtml(route('courses.show', $course).'"');
    }

    public function test_a_card_shows_the_summary_as_it_was_typed(): void
    {
        // 193 characters, so it is cut only if entities are counted instead of characters.
        $summary = 'Biology & Chemistry for "year 9"'.str_repeat(' & more', 23);
        $this->course(['summary' => $summary]);

        Livewire::actingAs($this->siteUser(SiteRole::Manager))->test(Catalogue::class)->assertSee($summary);
    }

    public function test_search_matches_title_and_code_in_any_case(): void
    {
        $this->course(['title' => 'Marine Biology', 'code' => 'BIO-1']);
        $this->course(['title' => 'Roman History', 'code' => 'HIS-1']);

        $page = Livewire::actingAs($this->siteUser(SiteRole::Manager))->test(Catalogue::class);

        $page->set('search', 'marine')->assertSee('Marine Biology')->assertDontSee('Roman History');
        $page->set('search', 'his-')->assertSee('Roman History')->assertDontSee('Marine Biology');
    }

    public function test_a_category_filter_includes_the_categories_below_it(): void
    {
        $science = Category::factory()->create(['name' => 'Science', 'parent_id' => null]);
        $biology = Category::factory()->create(['name' => 'Biology', 'parent_id' => $science->id]);
        $arts = Category::factory()->create(['name' => 'Arts', 'parent_id' => null]);
        $this->course(['title' => 'Marine life', 'category_id' => $biology->id]);
        $this->course(['title' => 'Painting', 'category_id' => $arts->id]);

        Livewire::actingAs($this->siteUser(SiteRole::Manager))->test(Catalogue::class)
            ->assertSee('Science / Biology')
            ->set('category', (string) $science->id)
            ->assertSee('Marine life')->assertDontSee('Painting');
    }

    public function test_managers_filter_by_status(): void
    {
        $this->course(['title' => 'Live one']);
        $this->course(['title' => 'Draft one', 'is_published' => false]);
        $this->course(['title' => 'Gone one'])->delete();

        $page = Livewire::actingAs($this->siteUser(SiteRole::Manager))->test(Catalogue::class)
            ->assertSee('Live one')->assertSee('Draft one')->assertDontSee('Gone one');

        $page->set('status', 'published')->assertSee('Live one')->assertDontSee('Draft one');
        $page->set('status', 'draft')->assertSee('Draft one')->assertDontSee('Live one');
        $page->set('status', 'deleted')->assertSee('Gone one')->assertDontSee('Live one');
    }

    public function test_the_deleted_filter_shows_nothing_extra_to_other_people(): void
    {
        $course = $this->course(['title' => 'Gone one', 'self_enrolment' => true]);
        $teacher = $this->enrolled($course, CourseRole::Teacher);
        $course->delete();

        Livewire::actingAs($teacher)->test(Catalogue::class)->set('status', 'deleted')->assertDontSee('Gone one');
    }

    /** @return array<string, array{SiteRole}> */
    public static function managers(): array
    {
        return ['admin' => [SiteRole::Admin], 'manager' => [SiteRole::Manager]];
    }

    #[DataProvider('managers')]
    public function test_managers_restore_a_deleted_course(SiteRole $role): void
    {
        $course = $this->course();
        $course->delete();

        Livewire::actingAs($this->siteUser($role))->test(Catalogue::class)
            ->set('status', 'deleted')->call('restore', $course->id)->assertOk();

        $this->assertNotSoftDeleted($course);
        $this->assertDatabaseHas('audit_events', ['name' => 'course.restored', 'course_id' => $course->id]);
    }

    public function test_teachers_students_and_others_cannot_restore_a_course(): void
    {
        $course = $this->course();
        $people = [$this->enrolled($course, CourseRole::Teacher), $this->enrolled($course, CourseRole::Assistant), $this->enrolled($course, CourseRole::Student), User::factory()->create()];
        $course->delete();

        foreach ($people as $person) {
            // The same answer as for an id that does not exist, so ids cannot be probed.
            Livewire::actingAs($person)->test(Catalogue::class)->call('restore', $course->id)->assertNotFound();
            Livewire::actingAs($person)->test(Catalogue::class)->call('restore', 999999)->assertNotFound();
        }

        $this->assertSoftDeleted($course);
    }

    public function test_a_key_never_reaches_someone_who_may_not_manage_the_course(): void
    {
        $course = $this->course(['self_enrolment' => true, 'enrolment_key' => 'SECRETKY']);

        foreach ([User::factory()->create(), $this->enrolled($course, CourseRole::Student), $this->enrolled($course, CourseRole::Assistant)] as $person) {
            $this->actingAs($person)->get(route('courses.index'))->assertOk()->assertDontSee('SECRETKY');
        }
    }

    public function test_the_number_of_queries_does_not_grow_with_the_list(): void
    {
        $student = User::factory()->create();
        $count = function (int $courses) use ($student): int {
            for ($i = 0; $i < $courses; $i++) {
                $course = $this->course();
                $course->enrolments()->create(['user_id' => $student->id, 'role' => CourseRole::Student]);
                $this->enrolled($course, CourseRole::Teacher);
            }
            $this->actingAs($student->fresh());
            DB::flushQueryLog();
            DB::enableQueryLog();
            $this->get(route('courses.index'))->assertOk();
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };

        $count(1); // the first request also loads the site settings
        $this->assertSame($count(2), $count(6));
    }
}
