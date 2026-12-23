<?php

namespace App\Personal;

use App\Files\FileStore;
use App\Models\CalendarEvent;
use App\Models\CalendarSubscription;
use App\Models\CourseUserFlag;
use App\Models\File;
use App\Models\PrivateFolder;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/** Removes what this module keeps about a person when their account is erased. Course and site events they added stay. */
final class PersonalData
{
    public static function erase(User $user): void
    {
        DB::transaction(function () use ($user) {
            PrivateFiles::folders($user)->whereNull('parent_id')->get()->each(fn (PrivateFolder $folder) => PrivateFiles::deleteFolder($user, $folder));
            File::where('attachable_type', $user->getMorphClass())->where('attachable_id', $user->id)->get()->each(fn (File $file) => FileStore::delete($file));

            $subscriptions = CalendarSubscription::where('user_id', $user->id)->pluck('id');
            CalendarEvent::whereIn('subscription_id', $subscriptions)->orWhere(fn ($own) => $own->where('user_id', $user->id)->where('type', 'user'))->delete();
            CalendarSubscription::whereKey($subscriptions)->delete();

            DashboardLayout::clear($user);
            $user->preferences()->delete();
            CourseUserFlag::where('user_id', $user->id)->delete();
            DB::table('recent_items')->where('user_id', $user->id)->delete();

            User::whereKey($user->id)->toBase()->update([
                'country' => null, 'city' => null, 'description' => null, 'interests' => null, 'web_page' => null, 'phone' => null,
                'email_visibility' => 'hidden', 'avatar_file_id' => null, 'avatar_description' => null, 'calendar_token' => null,
            ]);
        });
    }
}
