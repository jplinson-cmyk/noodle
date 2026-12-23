<?php

namespace Tests\Feature\Social;

use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Livewire\Messages\Icon;
use App\Livewire\Messages\MessagePreferences;
use App\Livewire\Messages\Messenger;
use App\Messages\Conversations;
use App\Messages\People;
use App\Models\Conversation;
use App\Models\Course;
use App\Models\Group;
use App\Models\Message;
use App\Models\User;
use App\Notifications\Messages\ContactRequested;
use App\Notifications\Messages\UnreadMessage;
use App\Support\Preferences;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Notification;
use Livewire\Livewire;
use Tests\TestCase;

class MessagingTest extends TestCase
{
    use RefreshDatabase;

    private Course $course;

    private User $ann;

    private User $ben;

    protected function setUp(): void
    {
        parent::setUp();

        $this->course = Course::factory()->create();
        $this->ann = $this->member();
        $this->ben = $this->member();
    }

    private function member(CourseRole $role = CourseRole::Student): User
    {
        return User::factory()->enrolledIn($this->course, $role)->create();
    }

    public function test_a_student_finds_a_classmate_and_they_talk(): void
    {
        Notification::fake();
        Livewire::actingAs($this->ann)->test(Messenger::class, ['drawer' => true])
            ->set('search', $this->ben->name)->assertSee($this->ben->name)
            ->call('writeTo', $this->ben->id)->assertSee('No messages yet')
            ->call('send')->assertHasErrors(['body' => 'required'])
            ->set('body', str_repeat('a', 4097))->call('send')->assertHasErrors(['body' => 'max'])
            ->set('body', "  <b>Hello</b>\nBen ")->call('send')->assertHasNoErrors()->assertSet('body', '')
            ->assertSee('<b>Hello</b>')->assertDontSeeHtml('<b>Hello</b>');

        $message = Message::sole();
        $this->assertSame("<b>Hello</b>\nBen", $message->body);
        Notification::assertSentTo($this->ben, UnreadMessage::class);
        Notification::assertNotSentTo($this->ann, UnreadMessage::class);

        Livewire::actingAs($this->ben)->test(Icon::class)->assertSee('1 unread');
        Livewire::test(Messenger::class, ['drawer' => true])->assertSee($this->ann->name)
            ->call('openConversation', $message->conversation_id)->assertSee('Today')
            ->set('body', 'Hi Ann')->call('send');
        Livewire::test(Icon::class)->assertDontSee('unread');
        $this->assertSame(1, Conversation::where('type', 'private')->count());
    }

    public function test_an_empty_conversation_does_not_show_to_the_other_person(): void
    {
        Livewire::actingAs($this->ann)->test(Messenger::class)->call('writeTo', $this->ben->id);

        $this->assertSame(['self'], Conversations::listFor($this->ben)->pluck('type')->all());
    }

    public function test_the_list_shows_every_conversation_newest_first_without_more_queries(): void
    {
        $count = function (): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            Conversations::listFor($this->ann->fresh());

            return count(DB::getQueryLog());
        };
        Conversations::send(Conversations::between($this->ann, $this->ben), $this->ben, 'From Ben');
        // The first look makes the person's own notes.
        $count();
        $few = $count();

        foreach (range(1, 4) as $n) {
            $this->travel(1)->minutes();
            Conversations::send(Conversations::between($this->ann, $person = $this->member()), $person, "From person {$n}");
        }

        $this->assertSame($few, $count());
        $list = Conversations::listFor($this->ann->fresh())->where('type', 'private');
        $this->assertSame(['From person 4', 'From person 3', 'From person 2', 'From person 1', 'From Ben'], $list->pluck('last.body')->values()->all());
        $this->assertSame([1, 1, 1, 1, 1], $list->pluck('unread')->values()->all());
    }

    public function test_everyone_has_notes_to_themselves(): void
    {
        Livewire::actingAs($this->ann)->test(Messenger::class, ['drawer' => true])->assertSee("{$this->ann->name} (you)")
            ->call('writeTo', $this->ann->id)->set('body', 'Buy a pencil')->call('send')->assertSee('Buy a pencil');

        $this->assertSame(0, Conversations::unreadCount($this->ann));
    }

    public function test_a_long_conversation_loads_in_steps_without_more_queries(): void
    {
        $conversation = Conversations::between($this->ann, $this->ben);
        foreach (range(1, 55) as $n) {
            Conversations::send($conversation, $this->ben, "Line {$n}.");
        }

        $page = Livewire::actingAs($this->ann)->test(Messenger::class, ['conversation' => $conversation])
            ->assertSee(['Line 55.', 'Show older messages'])->assertDontSee('Line 5.');
        DB::enableQueryLog();
        $page->call('showOlder')->assertSee('Line 5.')->assertDontSee('Show older messages');
        $this->assertLessThan(40, count(DB::getQueryLog()));
    }

    public function test_deleting_is_only_for_the_person_who_deletes(): void
    {
        $conversation = Conversations::between($this->ann, $this->ben);
        $first = Conversations::send($conversation, $this->ann, 'First line');
        Conversations::send($conversation, $this->ben, 'Second line');

        $page = Livewire::actingAs($this->ann)->test(Messenger::class, ['conversation' => $conversation])
            ->call('pickMessages', true)->set('picked', [(string) $first->id])->call('deletePicked')
            ->assertDontSee('First line')->assertSee('Second line');
        $this->actingAs($this->ben)->get(route('messages.conversation', $conversation))->assertSee(['First line', 'Second line']);

        $page = Livewire::actingAs($this->ann)->test(Messenger::class, ['drawer' => true])
            ->call('openConversation', $conversation->id)->call('deleteConversation')->assertDontSee('Second line');
        $this->assertSame(['self'], Conversations::listFor($this->ann)->pluck('type')->all());

        // A new message brings it back without the old ones.
        Conversations::send($conversation, $this->ben, 'Third line');
        $page->call('openConversation', $conversation->id)->assertSee('Third line')->assertDontSee(['First line', 'Second line']);
        $this->assertSame(3, Message::count());
    }

    public function test_starring_and_muting(): void
    {
        $conversation = Conversations::between($this->ann, $this->ben);
        Conversations::send($conversation, $this->ben, 'Hey');

        Livewire::actingAs($this->ann)->test(Messenger::class, ['drawer' => true])->call('openConversation', $conversation->id)
            ->call('star', true)->assertSee('Unstar conversation')->call('mute', true)->assertSee('Unmute conversation');
        Conversations::send($conversation, $this->ben, 'Are you there?');

        $this->assertSame([$conversation->id => 1], Conversations::unread($this->ann));
        $this->assertSame(0, Conversations::unreadCount($this->ann));
        $this->assertFalse((bool) Conversations::of($this->ben)->find($conversation->id)->is_starred);
    }

    public function test_privacy_choices_decide_who_may_write_but_never_stop_a_teacher(): void
    {
        Preferences::set($this->ben, 'message_privacy', 'contacts');
        $teacher = $this->member(CourseRole::Teacher);

        $page = Livewire::actingAs($this->ann)->test(Messenger::class, ['drawer' => true])->call('writeTo', $this->ben->id)
            ->assertSee(['You cannot write to', 'Add to contacts'])->assertDontSee('Write a message');
        $page->set('body', 'Sneaky')->call('send')->assertHasErrors(['body' => 'You cannot send messages to this person.']);
        $this->assertSame(0, Message::count());

        Livewire::actingAs($teacher)->test(Messenger::class, ['drawer' => true])->call('writeTo', $this->ben->id)
            ->set('body', 'See me after class')->call('send')->assertHasNoErrors();
        $this->assertSame(1, Message::count());
    }

    public function test_a_contact_request_is_asked_accepted_and_ended(): void
    {
        Notification::fake();
        Preferences::set($this->ben, 'message_privacy', 'contacts');

        Livewire::actingAs($this->ann)->test(Messenger::class, ['drawer' => true])->call('writeTo', $this->ben->id)
            ->call('addContact', $this->ben->id)->assertSee('Contact request sent')->call('addContact', $this->ben->id);
        Notification::assertSentToTimes($this->ben, ContactRequested::class, 1);
        $this->assertFalse(People::mayWrite($this->ann, $this->ben));

        // Nobody else can answer it.
        Livewire::actingAs($this->member())->test(Messenger::class)->call('acceptContact', $this->ann->id)->assertNotFound();

        $this->actingAs($this->ben)->get(route('messages.index', ['view' => 'requests']))->assertOk()->assertSee([$this->ann->name, 'Decline']);
        Livewire::test(Messenger::class)->call('acceptContact', $this->ann->id)
            ->call('showTab', 'requests')->assertSee('No contact requests')
            ->call('showTab', 'contacts')->assertSee($this->ann->name);
        $this->assertTrue(People::mayWrite($this->ann, $this->ben));

        Livewire::test(Messenger::class)->call('removeContact', $this->ann->id);
        $this->assertFalse(People::areContacts($this->ann, $this->ben));
    }

    public function test_a_blocked_person_cannot_write_and_is_not_told(): void
    {
        $conversation = Conversations::between($this->ann, $this->ben);
        Conversations::send($conversation, $this->ann, 'Hi');
        Livewire::actingAs($this->ben)->test(Messenger::class, ['conversation' => $conversation])
            ->call('block', $this->ann->id)->assertSee('You have blocked this user.')
            ->set('body', 'x')->call('send')->assertHasErrors('body');

        $page = Livewire::actingAs($this->ann)->test(Messenger::class, ['conversation' => $conversation])
            // A contact would not help, so the page does not offer one below the messages.
            ->assertSee('You cannot write to')->assertDontSee('blocked')->assertViewHas('needsContact', false);
        $page->call('addContact', $this->ben->id)->assertSee('Contact request sent');
        $this->assertSame(0, People::requests($this->ben)->count());
        $this->assertSame(0, $this->ben->notifications()->count());

        $page->set('body', 'Hello?')->call('send')->assertHasErrors('body')->assertDontSee('blocked');
        $this->assertSame('You cannot send messages to this person.', Gate::forUser($this->ann)->inspect('send', $conversation)->message());

        Livewire::actingAs($this->ben)->test(MessagePreferences::class)->assertSee($this->ann->name)
            ->call('unblock', $this->ann->id)->assertSee('You have not blocked anyone.');
        $this->assertTrue(People::mayWrite($this->ann, $this->ben));
    }

    public function test_preferences_are_saved_and_checked(): void
    {
        Livewire::actingAs($this->ann)->test(MessagePreferences::class)
            ->set('privacy', 'everyone')->call('save')->assertHasErrors('privacy')
            ->set('privacy', 'contacts')->set('enter', false)->call('save')->assertHasNoErrors();

        $this->assertSame('contacts', Preferences::get($this->ann->fresh(), 'message_privacy'));
        $this->get(route('preferences.messaging'))->assertOk()->assertSee('My contacts only');
        $this->get(route('messages.index', ['user' => $this->ben->id]))->assertOk()->assertDontSee('keydown.enter');
    }

    public function test_sending_is_limited(): void
    {
        $page = Livewire::actingAs($this->ann)->test(Messenger::class, ['conversation' => Conversations::between($this->ann, $this->ben)]);

        foreach (range(1, 30) as $n) {
            $page->set('body', "Message {$n}")->call('send')->assertHasNoErrors();
        }

        $page->set('body', 'One too many')->call('send')->assertHasErrors('body');
        $this->assertSame(30, Message::count());
    }

    public function test_a_group_conversation_is_for_its_members_while_group_messaging_is_on(): void
    {
        $group = Group::factory()->for($this->course)->create(['messaging' => true, 'name' => 'Red team']);
        Groups::add($group, [$this->ann->id, $this->ben->id]);
        $teacher = $this->member(CourseRole::Teacher);

        Livewire::actingAs($this->ann->fresh())->test(Messenger::class, ['drawer' => true])->assertSee('Red team');
        $conversation = Conversation::where('type', 'group')->sole();
        Livewire::test(Messenger::class, ['conversation' => $conversation])->set('body', 'Team talk')->call('send')->assertHasNoErrors();

        Livewire::actingAs($this->ben->fresh())->test(Messenger::class, ['drawer' => true])->assertSee(['Red team', 'Team talk']);
        $this->actingAs($teacher)->get(route('messages.conversation', $conversation))->assertNotFound();

        // Leaving the group ends the access at once.
        Groups::remove($group, [$this->ben->id]);
        $this->actingAs($this->ben->fresh())->get(route('messages.conversation', $conversation))->assertNotFound();

        $group->update(['messaging' => false]);
        $this->actingAs($this->ann->fresh())->get(route('messages.conversation', $conversation))->assertNotFound();

        // Deleting the group keeps the record, and still nobody opens it.
        $this->assertTrue(Groups::delete($group->fresh()));
        $this->assertSame(1, Message::count());
        $this->get(route('messages.conversation', $conversation))->assertNotFound();
    }

    public function test_the_email_waits_and_goes_out_once_and_only_while_unread(): void
    {
        $conversation = Conversations::between($this->ann, $this->ben);
        [$first, $second] = [Conversations::send($conversation, $this->ann, 'One'), Conversations::send($conversation, $this->ann, 'Two')];

        $this->assertTrue((new UnreadMessage($first))->shouldSend($this->ben));
        $this->assertFalse((new UnreadMessage($second))->shouldSend($this->ben));
        $this->assertTrue((new UnreadMessage($first))->withDelay($this->ben, 'mail')->isFuture());

        Conversations::markRead($conversation, $this->ben);
        $this->assertFalse((new UnreadMessage($first))->shouldSend($this->ben));
    }

    public function test_a_group_message_reaches_the_badge_of_members_who_never_opened_the_list(): void
    {
        $group = Group::factory()->for($this->course)->create(['messaging' => true]);
        Groups::add($group, [$this->ann->id, $this->ben->id]);
        Livewire::actingAs($this->ann->fresh())->test(Messenger::class);
        $conversation = Conversation::where('type', 'group')->sole();
        Conversations::send($conversation, $this->ann->fresh(), 'Team talk');
        $this->assertSame(1, Conversations::unreadCount($this->ben->fresh()));

        // Someone who joins later starts with nothing unread, and is told about what comes next.
        $carl = $this->member();
        Groups::add($group, [$carl->id]);
        Conversations::listFor($carl->fresh());
        $this->assertSame(0, Conversations::unreadCount($carl->fresh()));
        Conversations::send($conversation, $this->ann->fresh(), 'Welcome');
        $this->assertSame([$conversation->id => 1], Conversations::unread($carl->fresh()));
        $this->assertSame([$conversation->id => 2], Conversations::unread($this->ben->fresh()));
    }

    public function test_the_list_only_looks_things_up_once_everything_is_there(): void
    {
        $count = function (): int {
            Conversations::listFor($this->ann->fresh());
            DB::flushQueryLog();
            DB::enableQueryLog();
            Conversations::listFor($this->ann->fresh());

            return count(DB::getQueryLog());
        };
        $join = fn () => Groups::add(Group::factory()->for($this->course)->create(['messaging' => true]), [$this->ann->id]);
        $join();
        $few = $count();
        $join();
        $join();

        $this->assertSame($few, $count());
        $this->assertSame(3, Conversations::listFor($this->ann->fresh())->where('type', 'group')->count());
    }

    public function test_a_link_to_write_to_nobody_is_not_found(): void
    {
        $this->actingAs($this->ann)->get('/messages/with/abc')->assertNotFound();
        $this->get('/messages/with/99999999999999999999999')->assertNotFound();
    }

    public function test_the_drawer_stays_when_another_page_opens(): void
    {
        $this->actingAs($this->ann)->get(route('dashboard'))->assertOk()->assertSeeHtml(['x-persist="messages"', 'id="messages-drawer"'])->assertDontSee('Write a message');
    }
}
