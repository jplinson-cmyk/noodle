<?php

namespace Tests\Feature\Interface;

use App\Models\Course;
use App\Models\File;
use App\Models\User;
use App\Settings\Settings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Livewire\Component;
use Livewire\Livewire;
use Tests\TestCase;

class ComponentsTest extends TestCase
{
    use RefreshDatabase;

    public function test_page_header_shows_title_breadcrumbs_and_actions(): void
    {
        $this->blade(
            '<x-page-header title="Week <1>" :breadcrumbs="$crumbs"><x-slot:actions>Do it</x-slot:actions></x-page-header>',
            ['crumbs' => [['label' => 'Courses', 'url' => '/courses'], ['label' => 'Biology', 'url' => null]]],
        )
            ->assertSee('<a href="/courses"', false)
            ->assertSee('aria-current="page">Biology', false)
            ->assertSee('Week &lt;1&gt;', false)
            ->assertSee('Do it');
    }

    public function test_simple_components_render(): void
    {
        $this->blade('<x-card class="mt-2">Inside</x-card>')->assertSee('Inside')->assertSee('mt-2');
        $this->blade('<x-empty-state icon="book-open" title="Nothing here">Add one.</x-empty-state>')->assertSee('Nothing here')->assertSee('Add one.');
        $this->blade('<x-table><x-slot:head><th>Name</th></x-slot:head><tr><td>Ada</td></tr></x-table>')->assertSeeInOrder(['<thead>', '<tr><th>Name</th></tr>', '<td>Ada</td>'], false);
        $this->blade('<x-table><x-slot:head><tr><th>Name</th></tr></x-slot:head></x-table>')->assertDontSee('<tr><tr>', false);
        $this->blade('<x-progress :value="133" label="Course progress" />')->assertSee('aria-valuenow="100"', false)->assertSee('Course progress');

        foreach (['neutral', 'info', 'success', 'warning', 'danger'] as $tone) {
            $this->blade('<x-badge :tone="$tone">Late</x-badge>', ['tone' => $tone])->assertSee("bg-{$tone}-soft")->assertSee('Late');
        }
    }

    public function test_markdown_never_lets_a_script_through(): void
    {
        $this->blade('<x-markdown :text="$text" />', ['text' => '**Bold** <script>alert(1)</script> [x](javascript:alert(1))'])
            ->assertSee('<strong>Bold</strong>', false)
            ->assertDontSee('<script', false)
            ->assertDontSee('javascript:', false);
    }

    public function test_datetime_uses_the_persons_timezone(): void
    {
        $this->actingAs(User::factory()->create(['timezone' => 'Asia/Karachi']));

        $this->blade('<x-datetime :value="$value" />', ['value' => Carbon::parse('2026-01-05 20:00:00', 'UTC')])
            ->assertSee('6 Jan 2026, 01:00')
            ->assertSee('datetime="2026-01-05T20:00:00+00:00"', false);
    }

    public function test_file_list_links_to_the_checked_file_route(): void
    {
        $file = File::factory()->create(['name' => 'Notes <b>.pdf', 'size' => 2048]);

        $this->blade('<x-file-list :files="$files" />', ['files' => [$file]])
            ->assertSee(route('files.show', $file))
            ->assertSee('Notes &lt;b&gt;.pdf', false)
            ->assertSee('2 KB');
    }

    public function test_form_components_bind_label_and_show_errors(): void
    {
        $this->actingAs(User::factory()->create());

        Livewire::test(new class extends Component
        {
            public array $settings = ['body' => ''];

            public $files = [];

            public ?string $due_at = null;

            public function save(): void
            {
                $this->validate(['settings.body' => 'required', 'files' => 'required', 'due_at' => 'required'], [
                    'settings.body.required' => 'Write the page first.',
                    'files.required' => 'Add a file first.',
                    'due_at.required' => 'Pick a date first.',
                ]);
            }

            public function render(): string
            {
                return <<<'BLADE'
                <div>
                    <x-markdown-editor label="Page text" wire:model="settings.body" />
                    <x-file-input label="Your files" multiple wire:model="files" />
                    <x-datetime-input label="Due" wire:model="due_at" />
                </div>
                BLADE;
            }
        })
            ->assertSeeHtml('<label for="markdown-settings-body"')
            ->assertSeeHtml('wire:model="settings.body"')
            ->assertSeeHtml('<label for="file-files"')
            ->assertSeeHtml('type="datetime-local"')
            ->assertSee(Settings::get('max_upload_mb').' MB')
            ->call('save')
            ->assertSee('Write the page first.')
            ->assertSee('Add a file first.')
            ->assertSee('Pick a date first.')
            ->assertSeeHtml('aria-invalid="true"');
    }

    public function test_course_nav_shows_only_what_the_person_may_open(): void
    {
        app()->instance('noodle.modules', [['course_nav' => [
            ['label' => 'Everyone', 'route' => 'dashboard', 'icon' => 'home', 'order' => 1, 'can' => null],
            ['label' => 'Gradebook', 'route' => 'dashboard', 'icon' => 'chart-bar', 'order' => 2, 'can' => 'viewGradebook'],
        ]]]);

        $this->actingAs(User::factory()->create());

        $this->blade('<x-course-nav :course="$course" />', ['course' => Course::factory()->create()])
            ->assertSee('Everyone')
            ->assertDontSee('Gradebook');
    }

    public function test_markdown_preview_cleans_text_and_needs_a_login(): void
    {
        $this->post('/markdown/preview', ['text' => 'Hi'])->assertRedirect(route('login'));

        $this->actingAs(User::factory()->create())
            ->post(route('markdown.preview'), ['text' => "# Hi\n<img src=x onerror=alert(1)>"])
            ->assertOk()
            ->assertSee('<h1>Hi</h1>', false)
            ->assertDontSee('onerror', false);

        $this->post(route('markdown.preview'), ['text' => null])->assertOk();
        $this->postJson(route('markdown.preview'), ['text' => str_repeat('a', 200001)])->assertUnprocessable();
    }
}
