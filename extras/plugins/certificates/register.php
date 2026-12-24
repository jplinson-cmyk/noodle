<?php

use Addons\Certificates\Certificates;
use Addons\Certificates\CertificateType;
use Addons\Certificates\Models\Certificate;
use App\Models\Enrolment;
use App\Models\User;

// Nothing is returned in these two: a returned false would stop the listeners of the core.
Enrolment::updated(function (Enrolment $enrolment): void {
    if ($enrolment->wasChanged('completed_at') && $enrolment->completed_at !== null) {
        Certificates::issueFor($enrolment);
    }
});

User::updated(function (User $user): void {
    if ($user->wasChanged('erased_at') && $user->erased_at !== null) {
        Certificates::erase($user);
    }
});

return [
    'activity_types' => [CertificateType::class],
    'user_menu' => [['label' => 'My certificates', 'route' => 'certificates.mine', 'icon' => 'trophy', 'order' => 55, 'can' => null]],
    'notification_types' => [['key' => 'certificates.issued', 'group' => 'Course', 'label' => 'A certificate you received', 'mail' => true]],
    'blocks' => ['certificates' => ['label' => 'My certificates', 'component' => 'certificates::latest']],
    // The certificates people received are left out on purpose: a code is unique on the whole site.
    'content_tables' => ['certificates' => ['activities', 'activity_id', Certificate::class]],
    'own_data' => [fn (User $user): array => ['certificates' => Certificates::ownData($user)]],
];
