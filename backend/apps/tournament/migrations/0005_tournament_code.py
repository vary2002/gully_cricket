import secrets

from django.db import migrations, models

import apps.tournament.models

CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"


def assign_codes(apps, schema_editor):
    Tournament = apps.get_model("tournament", "Tournament")
    used = set()
    for t in Tournament.objects.all():
        code = None
        while code is None or code in used:
            code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(6))
        used.add(code)
        t.code = code
        t.save(update_fields=["code"])


class Migration(migrations.Migration):

    dependencies = [
        ('tournament', '0004_audit_overhaul'),
    ]

    operations = [
        migrations.AddField(
            model_name='tournament',
            name='code',
            field=models.CharField(max_length=6, null=True, editable=False),
        ),
        migrations.RunPython(assign_codes, migrations.RunPython.noop),
        migrations.AlterField(
            model_name='tournament',
            name='code',
            field=models.CharField(default=apps.tournament.models.new_tournament_code, editable=False,
                                   max_length=6, unique=True),
        ),
    ]
