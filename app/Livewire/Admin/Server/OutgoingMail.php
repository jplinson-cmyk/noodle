<?php

namespace App\Livewire\Admin\Server;

use App\Modules\AdminCourses\Sender;
use App\Settings\Settings;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;
use Throwable;

/** How this server sends email, and a button that proves it works. The connection itself is set in .env. */
#[Title('Test outgoing email')]
class OutgoingMail extends Component
{
    /** @var array{tone: string, text: string}|null */
    #[Locked]
    public ?array $result = null;

    public function boot(): void
    {
        Gate::authorize('manage-settings');
    }

    /** Only ever to the person who asks, so the page cannot be used to write to others. */
    public function sendTest(): void
    {
        $to = Auth::user()->email;

        if (! RateLimiter::attempt('test-mail:'.Auth::id(), 5, fn () => true)) {
            $this->result = ['tone' => 'warning', 'text' => __('Wait a minute before you send another one.')];

            return;
        }

        try {
            Mail::raw(__('This is a test. Email from :site works.', ['site' => Settings::get('site_name')]), fn ($message) => $message
                ->to($to)->subject(__('Test email from :site', ['site' => Settings::get('site_name')])));

            $this->result = ['tone' => 'success', 'text' => __('Sent to :address. If it does not arrive, look in the spam folder.', ['address' => $to])];
        } catch (Throwable $e) {
            report($e);
            $this->result = ['tone' => 'danger', 'text' => __('It could not be sent: :reason', ['reason' => Str::limit($e->getMessage(), 500)])];
        }
    }

    public function render(): View
    {
        $mailer = config('mail.default');
        $transport = config("mail.mailers.{$mailer}.transport", $mailer);

        return view('livewire.admin.server.outgoing-mail', [
            'sends' => ! in_array($transport, ['log', 'array'], true),
            'facts' => array_filter([
                __('Method') => $transport,
                __('Server') => $transport === 'smtp' ? config("mail.mailers.{$mailer}.host").':'.config("mail.mailers.{$mailer}.port") : null,
                __('Sender') => Sender::name().' <'.config('mail.from.address').'>',
                __('Replies go to') => Sender::replyTo() ?? __('The sender address'),
            ]),
        ]);
    }
}
