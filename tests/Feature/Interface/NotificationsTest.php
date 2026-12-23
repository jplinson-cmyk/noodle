<?php

namespace Tests\Feature\Interface;

use App\Livewire\Notifications\Bell;
use App\Livewire\Notifications\NotificationCentre;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Notifications\DatabaseNotification;
use Illuminate\Support\Str;
use Livewire\Livewire;
use Tests\TestCase;

class NotificationsTest extends TestCase
{
    use RefreshDatabase;

    private function notice(User $user, array $data = []): DatabaseNotification
    {
        return $user->notifications()->create([
            'id' => Str::uuid(),
            'type' => 'mark_released',
            'data' => $data + ['title' => 'Your mark is ready', 'url' => route('calendar')],
        ]);
    }

    public function test_not_9_bell_counts_unread_and_updates(): void
    {
        $user = User::factory()->create();
        $this->notice($user);
        $this->notice($user);

        $bell = Livewire::actingAs($user)->test(Bell::class)->assertSee('2');

        Livewire::actingAs($user)->test(NotificationCentre::class)
            ->call('markAllRead')
            ->assertDispatched('notifications-read')
            ->assertDontSee('New')
            ->assertDontSee('Mark all as read');

        $bell->dispatch('notifications-read')->assertDontSee('unread');
        $this->assertSame(0, $user->unreadNotifications()->count());
    }

    public function test_not_9_opening_marks_as_read_and_goes_there(): void
    {
        $user = User::factory()->create();
        $notice = $this->notice($user);

        Livewire::actingAs($user)->test(NotificationCentre::class)
            ->assertSee('Your mark is ready')
            ->call('open', $notice->id)
            ->assertRedirect(route('calendar'));

        $this->assertNotNull($notice->fresh()->read_at);
    }

    public function test_never_redirects_to_another_site(): void
    {
        $user = User::factory()->create();

        foreach (['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', url('/').'.evil.example/x'] as $url) {
            Livewire::actingAs($user)->test(NotificationCentre::class)
                ->call('open', $this->notice($user, ['url' => $url])->id)
                ->assertNoRedirect();
        }
    }

    public function test_must_not_read_or_open_another_persons_notifications(): void
    {
        $mine = User::factory()->create();
        $theirs = $this->notice(User::factory()->create(), ['title' => 'Private notice']);

        $page = Livewire::actingAs($mine)->test(NotificationCentre::class)->assertDontSee('Private notice');
        $page->call('markAllRead');
        $page->call('open', $theirs->id)->assertNotFound();

        $this->assertNull($theirs->fresh()->read_at);
    }

    public function test_x_10_long_lists_are_paged(): void
    {
        $user = User::factory()->create();

        foreach (range(1, 21) as $i) {
            $this->travel(1)->seconds();
            $this->notice($user, ['title' => "Notice {$i}."]);
        }

        Livewire::actingAs($user)->test(NotificationCentre::class)->assertSee('Notice 21.')->assertDontSee('Notice 1.');
    }

    public function test_guests_are_sent_to_log_in(): void
    {
        $this->get(route('notifications.index'))->assertRedirect(route('login'));
    }
}
