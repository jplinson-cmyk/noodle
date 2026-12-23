<?php

namespace Tests\Feature\Interface;

use App\Activities\ActivityTypes;
use App\Enums\CourseRole;
use App\Livewire\Content\CourseIndex;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\SitePolicy;
use App\Models\User;
use App\People\RoleSwitch;
use App\Settings\Settings;
use App\Settings\SiteImages;
use App\Support\EditMode;
use App\Support\Navigation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Blade;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Str;
use Illuminate\Support\ViewErrorBag;
use Livewire\Component;
use Livewire\Livewire;
use Tests\TestCase;

class FrameTest extends TestCase
{
    use RefreshDatabase;

    public function test_edit_mode_is_a_session_flag_that_nobody_else_can_set(): void
    {
        $this->post(route('edit-mode.update'), ['on' => 1])->assertRedirect(route('login'));
        $this->assertFalse(EditMode::on());

        $this->actingAs(User::factory()->create());
        $this->assertFalse(EditMode::on());

        $this->from(route('calendar'))->post(route('edit-mode.update'), ['on' => 1])->assertRedirect(route('calendar'));
        $this->assertTrue(EditMode::on());

        $this->post(route('edit-mode.update'), ['on' => 'perhaps'])->assertSessionHasErrors('on');
        $this->assertTrue(EditMode::on());

        $this->post(route('edit-mode.update'), ['on' => 0]);
        $this->assertFalse(EditMode::on());
    }

    public function test_the_switch_shows_only_when_the_page_asks_for_it(): void
    {
        $this->actingAs(User::factory()->create());

        $this->assertStringNotContainsString('role="switch"', $this->layout());
        $this->assertStringContainsString('role="switch" aria-checked="false"', $this->layout(['canEdit' => true]));

        EditMode::put(true);
        $this->assertStringContainsString('role="switch" aria-checked="true"', $this->layout(['canEdit' => true]));
    }

    public function test_a_student_who_switched_editing_on_gets_no_course_controls(): void
    {
        $course = Course::factory()->create(['is_published' => true]);
        $course->sections()->create(['title' => 'Week one', 'position' => 1]);
        $this->actingAs(User::factory()->create())->post(route('edit-mode.update'), ['on' => 1]);
        Enrolment::factory()->for($course)->create(['user_id' => auth()->id(), 'role' => CourseRole::Student]);
        auth()->user()->unsetRelation('enrolments');

        $this->get(route('courses.show', $course))->assertOk()
            ->assertSee('Week one')->assertDontSee('role="switch"', false)->assertDontSee('Activity or resource')->assertDontSee('Add section');

        $this->actingAs(User::factory()->admin()->create())->withSession(['edit_mode' => true])
            ->get(route('courses.show', $course))->assertSee('role="switch" aria-checked="true"', false)->assertSee('Activity or resource');
    }

    public function test_the_top_bar_has_the_main_links_of_each_role(): void
    {
        $labels = fn (?User $user) => array_column(Navigation::primary($user), 'label');

        $this->assertSame(['Home'], $labels(null));
        $this->assertSame(['Home', 'Dashboard', 'My courses'], $labels(User::factory()->create()));
        $this->assertSame(['Home', 'Dashboard', 'My courses', 'Site administration'], $labels(User::factory()->manager()->create()));
        $this->assertSame(['Home', 'Dashboard', 'My courses', 'Site administration'], $labels(User::factory()->admin()->create()));

        Settings::set('my_courses_enabled', false);
        $this->assertSame(['Home', 'Dashboard'], $labels(User::factory()->create()));
    }

    public function test_teachers_keep_the_edit_mode_switch_on_every_page_of_their_course(): void
    {
        $course = Course::factory()->create(['is_published' => true]);
        $teacher = Enrolment::factory()->for($course)->create(['role' => CourseRole::Teacher])->user;
        $student = Enrolment::factory()->for($course)->create(['role' => CourseRole::Student])->user;

        $this->actingAs($teacher)->get(route('courses.participants', $course))->assertOk()->assertSee('role="switch"', false);
        $this->assertStringNotContainsString('role="switch"', $this->layout(['course' => $course, 'canEdit' => false]));

        $this->actingAs($student)->get(route('courses.participants', $course))->assertOk()->assertDontSee('role="switch"', false);
    }

    public function test_every_tab_of_a_course_starts_its_breadcrumbs_at_my_courses(): void
    {
        $course = Course::factory()->create(['is_published' => true]);
        $teacher = Enrolment::factory()->for($course)->create(['role' => CourseRole::Teacher])->user;
        $student = Enrolment::factory()->for($course)->create(['role' => CourseRole::Student])->user;

        $wrong = [];

        foreach ([$teacher, $student] as $user) {
            foreach (Navigation::course($course, $user) as $tab) {
                $page = $this->actingAs($user)->followingRedirects()->get(route($tab['route'], $course))->assertOk()->getContent();

                if (! str_contains(Str::betweenFirst($page, 'aria-label="Breadcrumb"', '</li>'), 'href="'.route('my.courses').'"')) {
                    $wrong[] = $tab['route'];
                }
            }
        }

        $this->assertSame([], $wrong);
    }

    public function test_course_settings_end_with_their_buttons_in_order(): void
    {
        $course = Course::factory()->create();
        $teacher = Enrolment::factory()->for($course)->create(['role' => CourseRole::Teacher])->user;

        $this->actingAs($teacher)->get(route('courses.edit', $course))->assertOk()
            ->assertSeeInOrder(['Save and return', 'Save and display', 'Cancel']);
    }

    public function test_the_user_menu_switches_the_role_inside_a_course_only(): void
    {
        $course = Course::factory()->create(['is_published' => true]);
        $teacher = Enrolment::factory()->for($course)->create(['role' => CourseRole::Teacher])->user;
        $student = Enrolment::factory()->for($course)->create(['role' => CourseRole::Student])->user;
        $page = ['course' => $course];

        $this->actingAs($teacher);
        $this->assertStringContainsString('Switch role to', $this->layout($page));
        $this->assertStringNotContainsString('Switch role to', $this->layout());

        RoleSwitch::start($course, 'student');
        $html = $this->layout($page);
        $this->assertStringContainsString('action="'.route('courses.switch-role.reset', $course).'"', $html);
        $this->assertStringContainsString('Return to my normal role', $html);
        $this->assertStringNotContainsString('Switch role to', $html);

        $this->actingAs($student);
        $this->assertStringNotContainsString('Switch role to', $this->layout($page));
    }

    public function test_an_admin_can_leave_only_the_light_colours(): void
    {
        $this->actingAs(User::factory()->create());
        $parts = ['applyAppearance', 'value="dark"', 'Light or dark'];

        $page = $this->get(route('profile.edit'))->assertOk();
        foreach ($parts as $part) {
            $page->assertSee($part, false);
        }

        Settings::set('colour_modes', false);
        $page = $this->get(route('profile.edit'))->assertOk();
        foreach ($parts as $part) {
            $page->assertDontSee($part, false);
        }
    }

    public function test_help_is_a_button_and_on_a_phone_a_footer(): void
    {
        $footer = fn (string $html) => preg_match('/<footer.*<\/footer>/s', $html, $found) ? $found[0] : '';

        $this->assertSame('', $footer($this->get(route('login'))->getContent()));

        Settings::set('support_email', 'help@school.example');
        SitePolicy::factory()->create(['optional' => true]);

        // Somebody who cannot log in needs help most. This policy is not meant for visitors.
        $visitor = $footer($this->get(route('login'))->getContent());
        $this->assertStringContainsString('mailto:help@school.example', $visitor);
        $this->assertStringNotContainsString(route('policies.index'), $visitor);

        $html = $this->actingAs(User::factory()->create(['name' => 'Ada <Lovelace>']))->get(route('calendar'))->assertOk()->getContent();
        foreach (['mailto:help@school.example', route('policies.index'), 'You are logged in as Ada &lt;Lovelace&gt;.', route('logout')] as $part) {
            $this->assertStringContainsString($part, $footer($html));
            $this->assertStringContainsString($part, Str::between($html, 'page-help', '<footer'));
        }
    }

    public function test_a_form_section_with_a_required_field_starts_open(): void
    {
        $open = fn (string $fields) => preg_match('/<details[^>]* open/', Blade::render("<x-form-section title=\"Marks\">{$fields}</x-form-section>", ['errors' => new ViewErrorBag])) === 1;

        $this->assertTrue($open('<flux:input name="points" label="Points" required />'));
        $this->assertTrue($open('<flux:select name="scale" label="Scale" required><option>A</option></flux:select>'));
        $this->assertTrue($open('<input title="a > b" x-on:click="a > b" required>'));
        $this->assertFalse($open('<p>A mark is required to pass.</p><flux:input name="points" label="Not required" />'));
        $this->assertFalse($open('<flux:checkbox name="hidden" label="Hide" /><textarea></textarea> required >'));
    }

    public function test_the_phone_bar_opens_its_own_search_field(): void
    {
        $this->actingAs(User::factory()->create());
        $html = $this->layout();

        $this->assertSame(1, substr_count($html, 'type="search"'));
        $this->assertStringContainsString('aria-label="Close search"', $html);
    }

    public function test_menus_leave_out_missing_routes_and_what_the_person_may_not_open(): void
    {
        app()->instance('noodle.modules', [[
            'user_menu' => [
                ['label' => 'Second', 'route' => 'calendar', 'icon' => null, 'order' => 20],
                ['label' => 'First', 'route' => 'dashboard', 'icon' => null, 'order' => 10],
                ['label' => 'Not built', 'route' => 'no.such.route', 'icon' => null, 'order' => 30],
            ],
            'admin' => [['tab' => 'Users', 'group' => 'Accounts', 'label' => 'Log', 'route' => 'dashboard', 'order' => 1, 'can' => 'view-audit-log']],
            'course_reports' => [['label' => 'Logs', 'route' => 'courses.show', 'order' => 1, 'can' => 'viewReports']],
        ]]);
        $student = User::factory()->create();
        $admin = User::factory()->admin()->create();
        $course = Course::factory()->create();

        $this->assertSame(['First', 'Second'], array_column(Navigation::userMenu($student), 'label'));
        $this->assertSame([], Navigation::admin($student));
        $this->assertSame(['Log'], array_column(Navigation::admin($admin), 'label'));
        $this->assertSame([], Navigation::courseReports($course, $student));
        $this->assertSame(['Logs'], array_column(Navigation::courseReports($course, $admin), 'label'));
    }

    public function test_drawers_and_width_follow_the_layout_data(): void
    {
        $this->actingAs(User::factory()->admin()->create());
        Livewire::component('test-block', new class extends Component
        {
            public function render(): string
            {
                return '<div>Inside the block</div>';
            }
        });

        $plain = $this->layout();
        $this->assertStringNotContainsString('class="drawer ', $plain);
        $this->assertStringContainsString('<div class="frame">', $plain);

        $full = $this->layout(['blocks' => 'test-block', 'wide' => true]);
        $this->assertStringContainsString('drawer-end', $full);
        $this->assertStringContainsString('Inside the block', $full);
        $this->assertStringContainsString('frame frame-full', $full);

        if (class_exists(CourseIndex::class)) {
            $this->assertStringContainsString('drawer-start', $this->layout(['course' => Course::factory()->create()]));
        }
    }

    public function test_tabs_put_the_extra_ones_in_more(): void
    {
        $items = array_map(fn (int $i) => ['label' => "Tab {$i}", 'url' => "/tab-{$i}", 'current' => $i === 2, 'more' => $i === 1], range(1, 8));
        $html = Blade::render('<x-tabs :items="$items" />', ['items' => $items]);

        $this->assertSame(5, substr_count($html, 'data-tab '));
        $this->assertSame(8, substr_count($html, 'data-more-item='));
        $this->assertMatchesRegularExpression('/href="\/tab-2"[^>]*aria-current="page"/', $html);
        $this->assertStringNotContainsString('data-tab class="shrink-0"> <a href="/tab-1"', preg_replace('/\s+/', ' ', $html));
    }

    public function test_the_new_components_render(): void
    {
        $user = User::factory()->create(['name' => 'Ada Lovelace']);

        foreach ([
            '<x-alert tone="neutral">Quiet</x-alert>' => ['Quiet', 'bg-sunk-strong'],
            '<x-alert tone="danger" dismissible>Careful</x-alert>' => ['Careful', 'Dismiss this message'],
            '<x-block title="Timeline">Body<x-slot:actions>Menu</x-slot:actions></x-block>' => ['Timeline', 'Body', 'Menu'],
            '<x-form-row label="Name" for="n" help="Your full name" required><input id="n"></x-form-row>' => ['<label for="n"', 'Your full name', 'Required'],
            '<x-form-section title="General" open>Fields</x-form-section>' => ['General', 'Fields', 'Expand all', 'open'],
            '<x-sticky-footer>Save</x-sticky-footer>' => ['sticky-footer', 'Save'],
            '<x-help text="Why" />' => ['Why', 'aria-label="Help"'],
            '<x-avatar :user="$user" :size="50" />' => ['AL', 'width: 50px'],
            '<x-toggle label="Show dates" name="dates" />' => ['Show dates', 'ui-switch'],
            '<x-initials-bar label="Surname" />' => ['Surname', 'All', '>Z</button>'],
            '<x-page-header title="Quiz"><x-slot:icon><b>Q</b></x-slot:icon></x-page-header>' => ['<b>Q</b>', 'Quiz</h1>'],
        ] as $view => $expected) {
            $html = Blade::render($view, ['user' => $user, 'errors' => new ViewErrorBag]);

            foreach ($expected as $text) {
                $this->assertStringContainsString($text, $html, $view);
            }
        }

        foreach (ActivityTypes::all() as $key => $type) {
            $this->assertStringContainsString('text-kind-', Blade::render('<x-activity-icon :type="$key" />', ['key' => $key]));
        }
    }

    public function test_every_layout_has_the_dialog_that_asks_confirm_questions(): void
    {
        $grader = view('livewire.assignments.grader-layout', ['title' => null, 'slot' => ''])->render();

        foreach ([$this->layout(), $this->get(route('login'))->getContent(), $grader] as $html) {
            $this->assertSame(1, substr_count($html, '<dialog id="confirm-dialog"'));
        }
    }

    public function test_the_front_page_lists_only_courses_a_visitor_may_join(): void
    {
        Course::factory()->create(['title' => 'Open pottery', 'is_published' => true, 'self_enrolment' => true]);
        Course::factory()->create(['title' => 'Private pottery', 'is_published' => true, 'self_enrolment' => false]);
        Course::factory()->create(['title' => 'Draft pottery', 'is_published' => false, 'self_enrolment' => true]);
        Settings::set('front_summary', 'Welcome <script>alert(1)</script>**all**');

        $this->get(route('home'))->assertOk()->assertSessionMissing('url.intended')
            ->assertSee('Open pottery')->assertDontSee('Private pottery')->assertDontSee('Draft pottery')
            ->assertSee('<strong>all</strong>', false)->assertDontSee('alert(1)</script>', false);

        Settings::set('front_items_guest', ['search']);
        $this->get(route('home'))->assertDontSee('Open pottery')->assertSee('Search courses');

        Settings::set('force_login', true);
        $this->get(route('home'))->assertRedirect(route('login'));
        $this->assertSame(route('home'), session('url.intended'));
        $this->actingAs(User::factory()->create())->get(route('home'))->assertOk();
    }

    public function test_the_site_pictures_and_custom_links_replace_the_defaults(): void
    {
        $this->get(route('login'))->assertSee('<svg', false)->assertDontSee('<img', false);

        Settings::set('logo', 'site/logo.png');
        // Above the form and on the panel beside it, until a picture fills that panel.
        $this->assertSame(2, substr_count($this->get(route('login'))->getContent(), 'src="'.SiteImages::url('logo').'"'));

        Settings::set('login_background', 'site/back.jpg');
        $this->assertSame(1, substr_count($this->get(route('login'))->getContent(), 'src="'.SiteImages::url('logo').'"'));
        Settings::set('custom_menu', [['label' => 'Library <b>', 'url' => 'https://library.example', 'new_tab' => true]]);

        $this->get(route('login'))
            ->assertSee(SiteImages::url('logo'))
            ->assertSee(SiteImages::url('login_background'));
        $this->assertMatchesRegularExpression(
            '/href="https:\/\/library\.example"(?![^>]*wire:navigate)[^>]*target="_blank" rel="noopener"[^>]*>Library &lt;b&gt;</',
            $this->get(route('home'))->getContent(),
        );
    }

    public function test_a_planned_closure_is_announced_until_it_starts(): void
    {
        Settings::set('maintenance_mode', true);
        Settings::set('maintenance_announce_at', now()->addDay()->toDateTimeString());
        $this->get(route('home'))->assertSee('Maintenance is planned for');

        $this->travel(2)->days();
        $this->actingAs(User::factory()->admin()->create())->get(route('home'))->assertDontSee('Maintenance is planned for')->assertSee('Maintenance mode is on.');
    }

    public function test_only_a_plain_hex_brand_colour_reaches_the_page(): void
    {
        Settings::set('brand_colour', '#7a1f3d');
        $this->get(route('login'))->assertSee('--color-accent: #7a1f3d', false);

        Settings::set('brand_colour', 'red;}</style><script>');
        $this->get(route('login'))->assertDontSee('red;}', false);
    }

    private function layout(array $data = []): string
    {
        Route::get('/frame-test', fn () => null)->name('frame.test');

        return Blade::render('<x-layouts::app :title="null" :can-edit="$canEdit ?? null" :wide="$wide ?? false" :blocks="$blocks ?? null" :course="$course ?? null">Page</x-layouts::app>', $data);
    }
}
