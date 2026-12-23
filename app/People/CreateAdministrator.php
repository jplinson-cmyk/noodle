<?php

namespace App\People;

use App\Enums\SiteRole;
use App\Models\User;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class CreateAdministrator extends Command
{
    protected $signature = 'noodle:admin {name : Full name} {email : Email address}';

    protected $description = 'Create an administrator and show the link where they choose a password';

    public function handle(): int
    {
        $input = ['name' => $this->input->getArgument('name'), 'email' => Str::lower($this->input->getArgument('email'))];

        $validator = Validator::make($input, [
            'name' => ['required', 'string', 'max:255'],
            'email' => ['required', 'email', 'max:255', Rule::unique(User::class)],
        ]);

        if ($validator->fails()) {
            foreach ($validator->errors()->all() as $message) {
                $this->error($message);
            }

            return self::FAILURE;
        }

        $user = Accounts::invite($input['name'], $input['email'], SiteRole::Admin);

        // Shown here because email may not be set up yet when the first administrator is made.
        $this->info(__('Administrator created. Open this link within :days days to choose a password:', ['days' => Accounts::INVITATION_DAYS]));
        $this->line(Accounts::invitationUrl($user));

        return self::SUCCESS;
    }
}
