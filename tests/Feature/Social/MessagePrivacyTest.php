<?php

namespace Tests\Feature\Social;

use App\Enums\CourseRole;
use App\Livewire\Messages\Icon;
use App\Livewire\Messages\Messenger;
use App\Messages\Conversations;
use App\Models\AuditEvent;
use App\Models\Conversation;
use App\Models\Course;
use App\Models\Message;
use App\Models\User;
use App\Notifications\Messages\UnreadMessage;
use App\Settings\Settings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Route;
use Livewire\Features\SupportLockedProperties\CannotUpdateLockedPropertyException;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** Nobody outside a conversation can read it or change anything in it, whatever their role. */
class MessagePrivacyTest extends TestCase
{
    use RefreshDatabase;

    private const SECRET = 'The secret word is marmalade';

    private Course $course;

    private User $ann;

    private User $ben;

    private Conversation $private;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create();
        $this->ann = $this->member();
        $this->ben = $this->member();
        $this->private = Conversations::between($this->ann, $this->ben);
        Conversations::send($this->private, $this->ann, self::SECRET);
    }

    private function member(CourseRole $role = CourseRole::Student): User
    {
        return User::factory()->enrolledIn($this->course, $role)->create();
    }

    /** @return array<string, array{callable(self): User}> */
    public static function outsiders(): array
    {
        return [
            'admin' => [fn (self $t) => User::factory()->admin()->create()],
            'manager' => [fn (self $t) => User::factory()->manager()->create()],
            'admin who teaches the course' => [fn (self $t) => User::factory()->admin()->enrolledIn($t->course, CourseRole::Teacher)->create()],
            'teacher' => [fn (self $t) => $t->member(CourseRole::Teacher)],
            'assistant' => [fn (self $t) => $t->member(CourseRole::Assistant)],
            'classmate' => [fn (self $t) => $t->member()],
            'stranger' => [fn (self $t) => User::factory()->create()],
        ];
    }

    #[DataProvider('outsiders')]
    public function test_an_outsider_reads_nothing_through_any_page_or_action(callable $make): void
    {
        $outsider = $make($this);
        $secret = Message::sole();

        $this->assertSame(404, Gate::forUser($outsider)->inspect('view', $this->private)->status());
        $this->assertSame(404, Gate::forUser($outsider)->inspect('send', $this->private)->status());

        $this->actingAs($outsider);
        $this->get(route('messages.conversation', $this->private))->assertNotFound();
        $this->get(route('messages.index'))->assertOk()->assertDontSee('marmalade');
        Livewire::test(Messenger::class, ['conversation' => $this->private])->assertNotFound();
        Livewire::test(Messenger::class)->call('openConversation', $this->private->id)->assertNotFound();

        // Search, and the counter in the top bar.
        Livewire::test(Messenger::class)->set('search', 'marmalade')->assertOk()->assertSee('No messages found')->assertDontSee('secret word');
        Livewire::test(Icon::class)->assertDontSee('unread');
        $this->assertSame([], Conversations::unread($outsider));
        $this->assertSame(0, Message::query()->keptBy($outsider)->count());

        // Their own conversation gives no way into another one, even with the id of its message.
        $own = Livewire::test(Messenger::class)->call('openConversation', Conversations::between($outsider, $outsider)->id)->assertOk();
        $own->call('pickMessages', true)->set('picked', [$secret->id])->call('deletePicked')->assertOk()->assertDontSee('marmalade');
        $this->assertSame(0, DB::table('message_deletions')->count());

        foreach ($outsider->fresh()->notifications as $notice) {
            $this->assertStringNotContainsString('marmalade', json_encode($notice->data));
        }
    }

    #[DataProvider('outsiders')]
    public function test_the_open_conversation_cannot_be_swapped_from_the_browser(callable $make): void
    {
        $page = Livewire::actingAs($make($this))->test(Messenger::class);

        $this->expectException(CannotUpdateLockedPropertyException::class);
        $page->set('conversationId', $this->private->id);
    }

    public function test_every_messages_route_asks_for_a_signed_in_person(): void
    {
        $routes = collect(Route::getRoutes()->getRoutesByName())->keys()->filter(fn (string $name) => str_starts_with($name, 'messages.'));
        $this->assertEqualsCanonicalizing(['messages.index', 'messages.show', 'messages.conversation'], $routes->values()->all());

        $this->get(route('messages.index'))->assertRedirect(route('login'));
        $this->get(route('messages.show', $this->ann))->assertRedirect(route('login'));
        $this->get(route('messages.conversation', $this->private))->assertRedirect(route('login'));
    }

    public function test_both_members_read_it(): void
    {
        foreach ([$this->ann, $this->ben] as $member) {
            $this->actingAs($member)->get(route('messages.conversation', $this->private))->assertOk()->assertSee(self::SECRET);
            $this->assertTrue(Gate::forUser($member)->allows('send', $this->private));
        }
    }

    public function test_the_text_is_not_kept_in_the_browser_state_the_audit_log_or_the_email(): void
    {
        $page = Livewire::actingAs($this->ben)->test(Messenger::class, ['conversation' => $this->private])->assertSee(self::SECRET);
        $this->assertStringNotContainsString('marmalade', json_encode($page->snapshot));

        $this->assertStringNotContainsString('marmalade', AuditEvent::all()->toJson());
        $this->assertStringNotContainsString('marmalade', (string) (new UnreadMessage(Message::sole()))->toMail($this->ben)->render());
        $this->assertStringNotContainsString('marmalade', DB::table('notifications')->get()->toJson());
    }

    public function test_an_admin_who_deletes_an_account_or_ends_an_enrolment_still_reads_nothing(): void
    {
        $this->ann->enrolments()->update(['ended_at' => now()]);
        $this->ann->forceFill(['suspended_at' => now()])->save();

        $this->actingAs(User::factory()->admin()->create())->get(route('messages.conversation', $this->private))->assertNotFound();
        $this->actingAs($this->ben)->get(route('messages.conversation', $this->private))->assertOk()->assertSee(self::SECRET);
    }

    public function test_switching_messaging_off_hides_everything(): void
    {
        $open = Livewire::actingAs($this->ben)->test(Messenger::class, ['conversation' => $this->private])->assertOk();
        Settings::set('messaging_enabled', false);

        $this->get(route('messages.index'))->assertNotFound();
        $this->get(route('messages.conversation', $this->private))->assertNotFound();
        $this->get(route('preferences.messaging'))->assertNotFound();
        $open->set('body', 'Still here?')->assertNotFound();
        $this->get(route('dashboard'))->assertOk()->assertDontSee('unread conversations');
        $this->assertSame(1, Message::count());
    }

    public function test_a_person_opened_by_id_gives_the_same_answer_as_nobody(): void
    {
        $stranger = User::factory()->create(['name' => 'Zebulon Quist']);
        $this->actingAs($this->ann);

        foreach ([$stranger->id, 999999] as $id) {
            $this->followingRedirects()->get(route('messages.show', $id))->assertNotFound();

            foreach (['writeTo', 'addContact', 'removeContact', 'block', 'acceptContact', 'unblock'] as $action) {
                Livewire::test(Messenger::class)->call($action, $id)->assertNotFound();
            }
        }

        Livewire::test(Messenger::class)->set('search', 'Zebulon')->assertSee('Nobody found');
        $this->assertSame(1, Conversation::where('type', 'private')->count());
    }

    public function test_students_who_may_not_see_participants_cannot_find_each_other(): void
    {
        Settings::set('students_see_participants', false);
        $carl = $this->member();

        Livewire::actingAs($this->ann)->test(Messenger::class)->set('search', mb_substr($carl->name, 0, 5))->assertDontSee($carl->name)
            ->call('writeTo', $carl->id)->assertNotFound();
    }
}
