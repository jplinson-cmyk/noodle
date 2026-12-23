<?php

namespace App\Lti;

use App\Models\Activity;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Gate;

/**
 * The second step of LTI 1.3. The tool sends the browser here and gets the signed message back.
 * It runs without a session: the encrypted login hint says who is opening what.
 */
class Authorize
{
    public function __invoke(Request $request): Response
    {
        $ask = fn (string $key): string => is_string($request->input($key)) ? $request->input($key) : '';

        $hint = Launch::readHint($ask('login_hint'));
        abort_unless($hint !== null, 400, __('This link has expired. Go back to the course and open the activity again.'));

        $activity = Activity::with('course', 'ltiActivity')->where('type', 'lti')->find($hint['activity']);
        $user = User::whereNull('suspended_at')->whereNull('erased_at')->find($hint['user']);
        abort_unless($activity && $user, 404);
        Gate::forUser($user)->authorize('view', $activity);
        $tool = Launch::tool($activity);

        abort_unless($tool && $tool->version === '1.3' && hash_equals($tool->client_id, $ask('client_id')) && $hint['client'] === $tool->client_id, 400, __('The tool sent a wrong client id.'));
        // Exactly one of the registered addresses: anywhere else, a stranger could collect the message.
        abort_unless(in_array($ask('redirect_uri'), $tool->redirect_urls ?? [], true), 400, __('The tool asked for an address that is not registered.'));
        abort_unless($ask('scope') === 'openid' && $ask('response_type') === 'id_token' && $ask('response_mode') === 'form_post' && $ask('nonce') !== '', 400, __('The tool sent a request that is not complete.'));

        return response()->view('livewire.lti.send', [
            'title' => $activity->title,
            'url' => $ask('redirect_uri'),
            'fields' => ['id_token' => Launch::token($activity, $tool, $user, $ask('nonce')), 'state' => $ask('state')],
        ])->header('Cache-Control', 'no-store');
    }
}
