from django.db import migrations, models


def superusers_are_admins(apps, schema_editor):
    apps.get_model("users", "User").objects.filter(is_superuser=True).update(role="ADMIN")


class Migration(migrations.Migration):

    dependencies = [
        ('users', '0003_user_name'),
    ]

    operations = [
        migrations.AddField(
            model_name='user',
            name='role',
            field=models.CharField(choices=[('USER', 'User'), ('SUBSCRIBER', 'Subscriber'), ('ADMIN', 'Admin')],
                                   default='USER', max_length=20),
        ),
        migrations.RunPython(superusers_are_admins, migrations.RunPython.noop),
    ]
