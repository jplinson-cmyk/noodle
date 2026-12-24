<?php

namespace Tests\Feature\Addons;

use App\Addons\BadAddon;
use App\Addons\Package;
use App\Addons\Theme;
use App\Models\Course;
use App\Models\User;
use App\Settings\Settings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class ThemeTest extends TestCase
{
    use MakesAddons, RefreshDatabase;

    /** @return array<string, array{0: string}> */
    public static function published(): array
    {
        return collect(glob(dirname(__DIR__, 3).'/extras/themes/*', GLOB_ONLYDIR))->mapWithKeys(fn (string $folder) => [basename($folder) => [basename($folder)]])->all();
    }

    #[DataProvider('published')]
    public function test_every_theme_of_ours_can_be_used(string $id): void
    {
        config(['addons.folder' => base_path('extras/themes')]);
        $package = Package::open(base_path("extras/themes/{$id}"));
        $this->assertSame(['LICENSE.txt', 'README.md', 'noodle.json'], collect($package->files)->keys()->sort()->values()->all());
        $this->assertArrayHasKey($id, Theme::all());

        Settings::set('theme', $id);
        $css = Theme::css();

        $this->assertStringStartsWith(':root{--color-accent:'.$package->manifest['theme']['light']['accent'].';', $css);
        $this->assertStringContainsString('.dark{--color-accent:'.$package->manifest['theme']['dark']['accent'].';', $css);
        $this->assertSame(substr_count($css, '{'), substr_count($css, '}'));
        $this->assertDoesNotMatchRegularExpression('/<|url|@import/', $css);

        $course = Course::factory()->create(['is_published' => true]);
        $this->get(route('login'))->assertOk()->assertSee($css, false);
        $this->actingAs(User::factory()->admin()->create())->get(route('courses.show', $course))->assertOk()->assertSee($css, false);
    }

    public function test_the_published_themes_all_have_colours_of_their_own(): void
    {
        config(['addons.folder' => base_path('extras/themes')]);
        $themes = Theme::all();

        $this->assertCount(10, $themes);
        $this->assertCount(10, array_unique(array_map(fn (array $theme) => $theme['theme']['light']['accent'], $themes)));
        $this->assertCount(10, array_unique(array_map(fn (array $theme) => $theme['theme']['light']['paper'], $themes)));
    }

    /** @return array<string, array{0: string, 1: mixed, 2: string}> */
    public static function wrong(): array
    {
        return [
            'a colour is missing' => ['light.ink', null, 'Its colour "ink" for light mode'],
            'a colour is a name' => ['light.ink', 'red', 'Its colour "ink" for light mode'],
            'a short colour' => ['dark.line', '#fff', 'Its colour "line" for dark mode'],
            'capital letters' => ['dark.line', '#ABCDEF', 'Its colour "line" for dark mode'],
            'css behind a colour' => ['light.accent', '#1761a8;}body{display:none', 'Its colour "accent" for light mode'],
            'a line break behind a colour' => ['light.accent', "#1761a8\n", 'Its colour "accent" for light mode'],
            'a list for a colour' => ['light.accent', ['#1761a8'], 'Its colour "accent" for light mode'],
            'text for a mode' => ['dark', '#1761a8', 'Its colour "accent" for dark mode'],
            'an unknown choice' => ['choices.topbar', 'sticky', 'Its choice "topbar" must be one of these: plain, line, accent.'],
            'a choice is missing' => ['choices.login', null, 'Its choice "login"'],
            'a colour too many' => ['light.shadow', '#000000', 'It holds something that is not'],
            'a choice too many' => ['choices.css', 'body{}', 'It holds something that is not'],
            'a part too many' => ['css', 'body{display:none}', 'It holds something that is not'],
            'links nobody can read' => ['light.link', '#8cc0f0', 'In light mode the text colour "link" is hard to read on "paper": its contrast is 1.82 and must be at least 4.5.'],
            'buttons nobody can read' => ['dark.accent', '#8cc0f0', 'In dark mode the text colour "white" is hard to read on "accent"'],
            'errors nobody can read' => ['light.sunk', '#eaecef', 'In light mode the text colour "error" is hard to read on "sunk"'],
        ];
    }

    #[DataProvider('wrong')]
    public function test_a_theme_that_is_not_right_is_refused_with_the_reason(string $path, mixed $value, string $reason): void
    {
        $theme = json_decode($this->theme('calm')['noodle.json'], true)['theme'];
        $this->assertSame($theme, Theme::check($theme));

        if ($value === null) {
            data_forget($theme, $path);
        } else {
            data_set($theme, $path, $value);
        }

        try {
            Theme::check($theme);
            $this->fail('It was accepted.');
        } catch (BadAddon $e) {
            $this->assertStringContainsString($reason, $e->getMessage());
        }
    }

    public function test_the_chosen_theme_is_in_the_page_and_the_own_colour_of_the_site_comes_after_it(): void
    {
        $this->place('calm', $this->theme('calm'));
        $this->get(route('login'))->assertOk()->assertDontSee('--color-accent:', false)->assertSee('content="#ffffff" media', false);

        Settings::set('theme', 'calm');
        $this->get(route('login'))->assertOk()->assertSee('<style>:root{--color-accent:#1761a8;', false)->assertSee('content="#1f252b" media', false);

        Settings::set('brand_colour', '#7a1f5c');
        $this->get(route('login'))->assertOk()->assertSeeInOrder(['--color-accent:#1761a8;', '--color-accent: #7a1f5c;'], false);

        config(['addons.on' => false]);
        $this->get(route('login'))->assertOk()->assertDontSee('#1761a8', false);
    }

    public function test_a_page_never_breaks_on_a_theme_and_never_prints_css_from_a_file_or_the_setting(): void
    {
        $about = json_decode($this->theme('calm')['noodle.json'], true);
        $bad = ['</style><script>alert(1)</script>', '#1761a8}body{display:none}'];
        data_set($about, 'theme.light.paper', $bad[0]);
        $this->place('calm', ['noodle.json' => json_encode($about)]);
        $this->place('broken', ['noodle.json' => '{"id":"broken",']);
        $this->place('plain', ['noodle.json' => '"theme"']);
        $this->place('safe', $this->theme('safe'));
        File::put("{$this->temp}/noodle.json", $this->theme('safe')['noodle.json']);

        $this->assertSame(['safe'], array_keys(Theme::all()));

        foreach (['calm', 'broken', 'plain', 'nothere', '..', '../addons/safe', 'Safe', "safe\n", ...$bad, 5, ['safe']] as $value) {
            Settings::set('theme', $value);

            $this->assertSame('', Theme::css());
            $this->get(route('login'))->assertOk()->assertDontSee('--color-accent:', false)->assertDontSee('alert(1)', false)->assertDontSee('display:none}', false);
        }
    }

    public function test_the_log_in_form_moves_to_the_middle_only_when_the_other_side_is_empty(): void
    {
        $this->get(route('login'))->assertSee('auth-grid', false);

        Settings::set('welcome_message', 'Welcome back');
        $this->get(route('login'))->assertDontSee('auth-grid', false)->assertSee('Welcome back');
    }

    public function test_contrast_is_the_same_whichever_colour_comes_first(): void
    {
        $this->assertEqualsWithDelta(21, Theme::contrast('#000000', '#ffffff'), 0.001);
        $this->assertEqualsWithDelta(4.54, Theme::contrast('#ffffff', '#767676'), 0.005);
        $this->assertSame(Theme::contrast('#ca3120', '#f5ecdf'), Theme::contrast('#f5ecdf', '#ca3120'));
    }
}
