from django.db import migrations, models


def copy_username_to_name(apps, schema_editor):
    # Until now the sign-up form asked for "Your name" and stored it as the username.
    User = apps.get_model("users", "User")
    User.objects.filter(name="").update(name=models.F("username"))


class Migration(migrations.Migration):

    dependencies = [
        ('users', '0002_email_verified'),
    ]

    operations = [
        migrations.AddField(
            model_name='user',
            name='name',
            field=models.CharField(blank=True, max_length=150),
        ),
        migrations.RunPython(copy_username_to_name, migrations.RunPython.noop),
    ]
