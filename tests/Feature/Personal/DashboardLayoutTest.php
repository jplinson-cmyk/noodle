<?php

namespace Tests\Feature\Personal;

use App\Livewire\Home\CourseOverview;
use App\Livewire\Home\Dashboard;
use App\Models\Course;
use App\Models\DashboardBlock;
use App\Models\User;
use App\Personal\DashboardLayout;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Livewire\Livewire;
use Tests\TestCase;

class DashboardLayoutTest extends TestCase
{
    use RefreshDatabase;

    /** @return list<string> */
    private function types(User $user, string $region = 'main'): array
    {
        return DashboardLayout::blocks($user->fresh(), $region)->pluck('type')->all();
    }

    public function test_blocks_can_be_added_moved_and_removed_and_reset(): void
    {
        $user = User::factory()->create();
        $page = Livewire::actingAs($user)->test(Dashboard::class);
        $standard = $this->types($user);
        $this->assertSame('timeline', $standard[0]);

        $page->call('stepBlock', 'timeline', 1);
        $this->assertSame([$standard[1], 'timeline', ...array_slice($standard, 2)], $this->types($user));

        $page->call('dropBlock', 'timeline', 0);
        $this->assertSame($standard, $this->types($user));

        $page->call('switchBlock', 'timeline');
        $this->assertNotContains('timeline', $this->types($user));
        $this->assertContains('timeline', $this->types($user, 'side'));

        $page->call('removeBlock', 'recent')->call('addBlock', 'text');
        $this->assertSame(['courses', 'text'], $this->types($user));

        $page->call('resetLayout');
        $this->assertSame($standard, $this->types($user));
        $this->assertDatabaseCount('dashboard_blocks', 0);
    }

    public function test_every_block_may_go(): void
    {
        $user = User::factory()->create();

        foreach (['main', 'side'] as $region) {
            foreach (DashboardLayout::blocks($user, $region) as $block) {
                DashboardLayout::remove($user->fresh(), $block->key());
            }
        }

        $this->assertSame([[], []], [$this->types($user), $this->types($user, 'side')]);
    }

    public function test_a_text_block_shows_markdown_without_raw_html(): void
    {
        $user = User::factory()->create();
        DashboardLayout::add($user, 'text');
        $key = DashboardLayout::blocks($user->fresh(), 'main')->last()->key();

        Livewire::actingAs($user)->test(Dashboard::class)
            ->call('editText', $key)
            ->set('textTitle', 'My notes')->set('textBody', '**Swim** <script>alert(1)</script>')->call('saveText')->assertHasNoErrors();

        Livewire::test(Dashboard::class)->assertSee('My notes')->assertSeeHtml('<strong>Swim</strong></p>')->assertDontSeeHtml('<script>alert(1)');
    }

    public function test_an_empty_text_block_shows_only_in_edit_mode(): void
    {
        $user = User::factory()->create();
        DashboardLayout::add($user, 'text');

        Livewire::actingAs($user)->test(Dashboard::class)->assertDontSee('Empty. Choose Configure');
        session(['edit_mode' => true]);
        Livewire::test(Dashboard::class)->assertSee('Empty. Choose Configure');
    }

    public function test_deleting_a_block_asks_first(): void
    {
        $user = User::factory()->create();
        session(['edit_mode' => true]);

        $page = Livewire::actingAs($user)->test(Dashboard::class)->call('askRemove', 'recent')
            ->assertSee('Delete the Recently accessed items block from your dashboard?');
        $this->assertContains('recent', $this->types($user));

        $page->call('removeBlock', 'recent');
        $this->assertNotContains('recent', $this->types($user));
        $page->call('askRemove', 'recent')->assertNotFound();
    }

    public function test_nobody_reaches_the_blocks_of_someone_else(): void
    {
        [$me, $other] = User::factory()->count(2)->create();
        DashboardLayout::add($other, 'text');
        $key = DashboardBlock::where('user_id', $other->id)->where('type', 'text')->sole()->key();

        foreach ([['editText', $key], ['removeBlock', $key], ['stepBlock', $key, 1]] as $call) {
            Livewire::actingAs($me)->test(Dashboard::class)->call(...$call)->assertNotFound();
        }

        $this->assertContains('text', $this->types($other));
    }

    public function test_courses_can_be_starred_removed_from_view_and_searched(): void
    {
        [$reef, $kelp] = [Course::factory()->create(['title' => 'Reef studies']), Course::factory()->create(['title' => 'Kelp studies'])];
        $student = User::factory()->enrolledIn($reef)->enrolledIn($kelp)->create();
        $page = Livewire::actingAs($student)->test(CourseOverview::class)->assertSee('Reef studies')->assertSee('Kelp studies');

        $page->call('star', $reef->id)->call('choose', 'filter', 'starred')->assertSee('Reef studies')->assertDontSee('Kelp studies');
        $page->call('choose', 'filter', 'all')->call('removeFromView', $reef->id)->assertDontSee('Reef studies');
        $page->call('choose', 'filter', 'hidden')->assertSee('Reef studies')->assertDontSee('Kelp studies');
        $page->call('choose', 'filter', 'all')->set('search', 'kelp')->assertSee('Kelp studies')->set('search', 'whale')->assertDontSee('Kelp studies');
        $page->call('choose', 'layout', 'list')->call('choose', 'layout', 'summary')->assertOk();

        // The choice is still there next time.
        Livewire::test(CourseOverview::class)->assertSet('layout', 'summary');
        $page->call('star', Course::factory()->create()->id)->assertNotFound();
    }
}
