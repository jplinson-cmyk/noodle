<?php

namespace App\Livewire\Messages;

use App\Accounts\EnsureAccountReady;
use App\Messages\Conversations;
use App\Messages\People;
use App\Models\Conversation;
use App\Models\Message;
use App\Models\User;
use App\Support\LocalTime;
use App\Support\Preferences;
use App\Support\Text;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Component;

/**
 * The list of conversations and the open one, in the drawer and on the full page.
 * Conversations are only looked up among the signed-in person's own, on every request.
 */
class Messenger extends Component
{
    private const PER_MINUTE = 30;

    private const STEP = 50;

    #[Locked]
    public bool $drawer = false;

    #[Locked]
    public ?int $conversationId = null;

    /** chats, contacts or requests */
    #[Locked]
    public string $tab = 'chats';

    #[Locked]
    public int $shown = self::STEP;

    #[Locked]
    public bool $picking = false;

    /** @var list<int|string> messages ticked for deletion */
    public array $picked = [];

    public string $search = '';

    public string $body = '';

    public function boot(): void
    {
        EnsureAccountReady::demandProof();
    }

    public function mount(?Conversation $conversation = null): void
    {
        abort_unless(Conversations::enabled(), 404);

        if ($conversation?->exists) {
            $this->openConversation($conversation->id);
        } elseif (! $this->drawer && $person = request()->integer('user')) {
            $this->writeTo($person);
        } elseif (! $this->drawer && request()->query('view') === 'requests') {
            $this->tab = 'requests';
        }
    }

    public function hydrate(): void
    {
        abort_unless(Conversations::enabled(), 404);
    }

    public function showTab(string $tab): void
    {
        abort_unless(in_array($tab, ['chats', 'contacts', 'requests'], true), 404);

        $this->tab = $tab;
        $this->search = '';
    }

    public function openConversation(int $id): void
    {
        $this->conversationId = $this->find($id)->id;
        $this->reset('body', 'picked', 'picking', 'shown');
        $this->resetValidation();
        Conversations::markRead($this->conversation(), Auth::user());
        $this->dispatch('messages-changed');
        $this->dispatch('conversation-opened');
    }

    /** Only someone whose name this person can already see. For anyone else the answer is the same as for nobody. */
    public function writeTo(int $userId): void
    {
        $this->openConversation(Conversations::between(Auth::user(), $this->person($userId))->id);
    }

    public function closeConversation(): void
    {
        $this->reset('conversationId', 'body', 'picked', 'picking', 'shown');
        $this->resetValidation();
    }

    public function showOlder(): void
    {
        $this->shown += self::STEP;
    }

    public function send(): void
    {
        $conversation = $this->conversation();
        $allowed = Gate::inspect('send', $conversation);

        // The other person may have changed their mind while the page was open.
        if ($allowed->denied()) {
            throw ValidationException::withMessages(['body' => $allowed->message()]);
        }

        $this->body = trim($this->body);
        $input = $this->validate(['body' => ['required', 'string', 'max:'.Conversations::MAX_LENGTH]], attributes: ['body' => __('message')]);

        if (! RateLimiter::attempt('message:'.Auth::id(), self::PER_MINUTE, fn () => true)) {
            throw ValidationException::withMessages(['body' => __('You are sending messages very quickly. Wait a minute and try again.')]);
        }

        Conversations::send($conversation, Auth::user(), $input['body']);
        $this->reset('body');
        $this->dispatch('conversation-opened');
    }

    public function star(bool $starred): void
    {
        Conversations::star($this->conversation(), Auth::user(), $starred);
    }

    public function mute(bool $muted): void
    {
        Conversations::mute($this->conversation(), Auth::user(), $muted);
        $this->dispatch('messages-changed');
    }

    public function pickMessages(bool $on): void
    {
        $this->picking = $on;
        $this->picked = [];
    }

    public function deletePicked(): void
    {
        Conversations::deleteMessages($this->conversation(), Auth::user(), array_map(intval(...), array_slice($this->picked, 0, 1000)));
        $this->pickMessages(false);
    }

    public function deleteConversation(): void
    {
        Conversations::clear($this->conversation(), Auth::user());

        $this->drawer ? $this->closeConversation() : $this->redirectRoute('messages.index', navigate: true);
    }

    public function addContact(int $userId): void
    {
        People::request(Auth::user(), $this->person($userId));
    }

    public function acceptContact(int $userId): void
    {
        People::accept(Auth::user(), People::requests(Auth::user())->findOrFail($userId));
        Flux::toast(variant: 'success', text: __('Contact added.'));
    }

    /** Also declines a request, or takes one back. */
    public function removeContact(int $userId): void
    {
        People::removeContact(Auth::user(), $this->person($userId));
    }

    public function block(int $userId): void
    {
        People::block(Auth::user(), $this->person($userId));
    }

    public function unblock(int $userId): void
    {
        People::unblock(Auth::user(), People::blocked(Auth::user())->findOrFail($userId));
    }

    public function render(): View
    {
        $user = Auth::user();
        $open = $this->conversationId === null ? null : $this->conversation();

        if ($open) {
            // Whoever has the conversation in front of them has read it.
            Conversations::markRead($open, $user);
        }

        $searching = trim($this->search) !== '';
        $list = $this->drawer && $open ? collect() : ($searching ? collect() : Conversations::listFor($user));

        $view = view('livewire.messages.messenger', [
            'open' => $open,
            'sections' => [
                'starred' => $list->filter(fn (Conversation $conversation) => (bool) $conversation->is_starred),
                'group' => $list->filter(fn (Conversation $conversation) => ! $conversation->is_starred && $conversation->type === 'group'),
                'private' => $list->filter(fn (Conversation $conversation) => ! $conversation->is_starred && $conversation->type !== 'group'),
            ],
            'contacts' => $this->tab === 'contacts' ? People::contacts($user)->get() : collect(),
            'requests' => $this->tab === 'requests' ? People::requests($user)->get() : collect(),
            'requestCount' => $this->drawer && $open ? 0 : People::requests($user)->count(),
            'found' => $searching ? $this->found() : null,
            ...$open ? $this->thread($open) : [],
        ]);

        return $this->drawer ? $view : $view->title(__('Messages'));
    }

    /** @return array<string, mixed> */
    private function thread(Conversation $conversation): array
    {
        $user = Auth::user();
        $other = Conversations::otherIn($conversation, $user);
        $messages = Message::query()->keptBy($user)->where('messages.conversation_id', $conversation->id)
            ->with('sender')->orderByDesc('messages.id')->limit($this->shown + 1)->get();

        return [
            'other' => $other,
            'hasOlder' => $messages->count() > $this->shown,
            'days' => $messages->take($this->shown)->reverse()->groupBy(fn (Message $message) => substr(LocalTime::forInput($message->created_at, $user), 0, 10)),
            'canSend' => $user->can('send', $conversation),
            'blocked' => $conversation->type === 'private' && $other && People::hasBlocked($user, $other),
            'relation' => $conversation->type === 'private' && $other ? People::relation($user, $other) : null,
            'needsContact' => $conversation->type === 'private' && $other && People::needsContact($user, $other),
            'enterSends' => (bool) Preferences::get($user, 'message_enter_to_send', true),
        ];
    }

    /** Today, Yesterday or the date, in the reader's timezone. $day is Y-m-d. */
    public static function dayLabel(string $day): string
    {
        return match ($day) {
            substr(LocalTime::forInput(now(), Auth::user()), 0, 10) => __('Today'),
            substr(LocalTime::forInput(now()->subDay(), Auth::user()), 0, 10) => __('Yesterday'),
            default => Date::parse($day)->format('j F Y'),
        };
    }

    /** @return array{people: Collection<int, User>, messages: Collection<int, Message>} */
    private function found(): array
    {
        $user = Auth::user();
        $words = mb_substr(trim($this->search), 0, 100);

        return [
            'people' => Text::contains(People::findable($user), 'name', $words)->limit(20)->get(),
            'messages' => Text::contains(Message::query()->keptBy($user), 'messages.body', $words)
                ->whereIn('messages.conversation_id', Conversations::of($user)->select('conversations.id'))
                ->with('sender')->orderByDesc('messages.id')->limit(20)->get(),
        ];
    }

    private function conversation(): Conversation
    {
        abort_if($this->conversationId === null, 404);

        return $this->find($this->conversationId);
    }

    private function find(int $id): Conversation
    {
        $conversation = Conversations::of(Auth::user())->with(['members', 'group'])->findOrFail($id);
        Gate::authorize('view', $conversation);

        return $conversation;
    }

    private function person(int $id): User
    {
        $person = User::findOrFail($id);
        abort_unless(People::knows(Auth::user(), $person), 404);

        return $person;
    }
}
